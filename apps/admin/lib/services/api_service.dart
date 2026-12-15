import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import 'package:http/io_client.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../config.dart';
import 'api_exception.dart';

class ApiService {
  static String get baseUrl => Config.apiBaseUrl;
  static String get _host => Uri.parse(baseUrl).host;

  static const Duration _defaultTimeout = Duration(seconds: 45);
  static const Duration _connectTimeout = Duration(seconds: 10);

  // ---- DNS-over-HTTPS helpers ----
  static String? _cachedIp;
  static DateTime? _cacheExpiry;

  static Future<String> _resolveHost() async {
    if (_cachedIp != null &&
        _cacheExpiry != null &&
        DateTime.now().isBefore(_cacheExpiry!)) {
      return _cachedIp!;
    }

    final host = _host;

    // Try DoH via Cloudflare (bypasses carrier DNS)
    try {
      final dohClient = http.Client();
      try {
        final dohUrl =
            Uri.parse('https://cloudflare-dns.com/dns-query?name=$host&type=A');
        final resp = await dohClient
            .get(dohUrl, headers: {'accept': 'application/dns-json'})
            .timeout(const Duration(seconds: 5));
        if (resp.statusCode == 200) {
          final data = jsonDecode(resp.body) as Map<String, dynamic>;
          final answers = data['Answer'] as List?;
          if (answers != null) {
            for (final a in answers) {
              final record = a as Map;
              if (record['type'] == 1) {
                final ip = record['data'] as String;
                _cachedIp = ip;
                _cacheExpiry =
                    DateTime.now().add(const Duration(hours: 1));
                return ip;
              }
            }
          }
        }
      } finally {
        dohClient.close();
      }
    } catch (_) {
      // DoH failed — fall through to system DNS
    }

    // Fallback to system DNS
    final results =
        await InternetAddress.lookup(host).timeout(const Duration(seconds: 5));
    if (results.isNotEmpty) {
      _cachedIp = results[0].address;
      _cacheExpiry = DateTime.now().add(const Duration(hours: 1));
      return results[0].address;
    }

    throw Exception('Could not resolve host: $host');
  }

  static Future<IOClient> _createDohClient() async {
    final ip = await _resolveHost();
    final origHost = _host;

    final httpClient = HttpClient();
    httpClient.connectionFactory = (uri, proxyHost, proxyPort) {
      final port = uri.port;
      Future<Socket> connect() async {
        final socket = await Socket.connect(ip, port)
            .timeout(_connectTimeout);
        if (uri.scheme == 'https') {
          return await SecureSocket.secure(socket, host: origHost)
              .timeout(_defaultTimeout);
        }
        return socket;
      }
      return Future.value(ConnectionTask.fromSocket(connect(), () {}));
    };
    return IOClient(httpClient);
  }

  static bool? _preferStandardClient;
  static http.Client? _sharedStandardClient;
  static IOClient? _sharedDohClient;
  static String? _clientBaseUrl;

  static void _resetClientsIfUrlChanged() {
    if (_clientBaseUrl != null && _clientBaseUrl != baseUrl) {
      _sharedStandardClient?.close();
      _sharedDohClient?.close();
      _sharedStandardClient = null;
      _sharedDohClient = null;
      _preferStandardClient = null;
      _cachedIp = null;
      _cacheExpiry = null;
    }
    _clientBaseUrl = baseUrl;
  }

  static Future<http.Client> _createClient() async {
    // Prefer the standard client (uses platform DNS/TLS). Fall back to the
    // DoH + direct-IP client only if normal networking fails. Clients are
    // shared and reused across requests so keep-alive connections are
    // preserved instead of paying a TCP+TLS handshake per request.
    _resetClientsIfUrlChanged();
    if (_preferStandardClient == null) {
      try {
        final probe = http.Client();
        final resp = await probe
            .get(Uri.parse('https://$_host/'), headers: {'accept': 'text/html'})
            .timeout(const Duration(seconds: 8));
        probe.close();
        _preferStandardClient =
            resp.statusCode >= 200 && resp.statusCode < 600;
      } catch (_) {
        _preferStandardClient = false;
      }
    }
    if (_preferStandardClient == true) {
      return _sharedStandardClient ??= http.Client();
    }
    return _sharedDohClient ??= await _createDohClient();
  }

  static Future<bool> checkConnectivity() async {
    // A DNS lookup is not connectivity: a stopped tunnel, a captive portal and
    // a stale Backend URL all resolve fine and then answer with an HTML page.
    // Only a JSON `/config` response proves the API is actually reachable.
    try {
      final res = await http
          .get(
            Uri.parse('$baseUrl/config'),
            headers: const {'Accept': 'application/json'},
          )
          .timeout(const Duration(seconds: 8));
      if (res.statusCode != 200) return false;
      return jsonDecode(res.body) is Map;
    } catch (_) {
      return false;
    }
  }

  /// Every endpoint in this app answers JSON. A web page or a plain-text
  /// interstitial (ngrok ERR_NGROK_*, captive portal, stale Backend URL) means
  /// the request never reached the API. Report that plainly instead of letting
  /// `jsonDecode` throw `FormatException: Unexpected character ...`.
  static void _ensureJsonResponse(http.Response res) {
    final body = res.body.trim();
    if (body.isEmpty) return;

    final contentType = (res.headers['content-type'] ?? '').toLowerCase();
    final first = body[0];
    final looksLikeJson = first == '{' ||
        first == '[' ||
        first == '"' ||
        first == '-' ||
        (first.codeUnitAt(0) >= 0x30 && first.codeUnitAt(0) <= 0x39) ||
        body == 'true' ||
        body == 'false' ||
        body == 'null';
    if (looksLikeJson && !contentType.contains('text/html')) return;

    final requested = res.request?.url.toString() ?? baseUrl;
    final isWebPage = contentType.contains('text/html') || first == '<';
    throw ApiException(
      isWebPage
          ? 'The server returned a web page instead of data (HTTP ${res.statusCode}).\n'
              'Request: $requested\n'
              'Backend: $baseUrl\n'
              'Check the Backend setting — it may be pointing at a website or '
              'an outdated server instead of the API.'
          : 'The server returned an unexpected response (HTTP ${res.statusCode}).\n'
              'Request: $requested\n'
              'Backend: $baseUrl\n'
              'Check the Backend setting or try again once the server is back.',
      statusCode: res.statusCode,
    );
  }

  static Future<http.Response> _send(
    Future<http.Response> Function(http.Client client) run, {
    bool skipRefresh = false,
  }) async {
    final client = await _createClient();
    // Shared client is reused across requests — do NOT close it here.
    final res = await run(client).timeout(_defaultTimeout);
    // Access tokens are short-lived. If one lapsed mid-flight, mint a new one
    // now so the user's next action goes through without a visible logout.
    if (!skipRefresh && res.statusCode == 401) {
      await _refreshAccessToken();
    }
    _ensureJsonResponse(res);
    return res;
  }

  static Future<http.Response> _get(
    Uri uri, {
    Map<String, String>? headers,
  }) async {
    return _send((client) => client.get(uri, headers: headers));
  }

  static Future<http.Response> _post(
    Uri uri, {
    Map<String, String>? headers,
    Object? body,
    bool skipRefresh = false,
  }) async {
    return _send(
      (client) => client.post(uri, headers: headers, body: body),
      skipRefresh: skipRefresh,
    );
  }

  static Future<http.Response> _put(
    Uri uri, {
    Map<String, String>? headers,
    Object? body,
  }) async {
    return _send((client) => client.put(uri, headers: headers, body: body));
  }

  static Future<http.Response> _delete(
    Uri uri, {
    Map<String, String>? headers,
  }) async {
    return _send((client) => client.delete(uri, headers: headers));
  }

  static SharedPreferences? _prefs;
  static Future<SharedPreferences> get _prefsInstance async =>
      _prefs ??= await SharedPreferences.getInstance();

  static String? _cachedToken;
  static String? _cachedRefreshToken;
  static DateTime? _accessTokenExpiry;

  static DateTime? _jwtExpiry(String token) {
    try {
      final parts = token.split('.');
      if (parts.length < 2) return null;
      final payload = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))));
      final exp = payload is Map ? payload['exp'] : null;
      if (exp is num) return DateTime.fromMillisecondsSinceEpoch(exp.toInt() * 1000);
    } catch (_) {}
    return null;
  }

  /// Swaps the refresh token for a new short-lived access token.
  static Future<bool> _refreshAccessToken() async {
    if (_refreshing) return false;
    final refresh = await getRefreshToken();
    if (refresh == null || refresh.isEmpty) return false;
    _refreshing = true;
    try {
      final res = await _post(
        Uri.parse('$baseUrl/auth/refresh'),
        headers: {'Content-Type': 'application/json', 'ngrok-skip-browser-warning': 'true'},
        body: jsonEncode({'refresh_token': refresh}),
        skipRefresh: true,
      );
      if (res.statusCode != 200) return false;
      final body = jsonDecode(res.body);
      if (body is! Map) return false;
      final token = body['token'];
      if (token is! String || token.isEmpty) return false;
      await saveToken(token);
      final newRefresh = body['refresh_token'];
      if (newRefresh is String && newRefresh.isNotEmpty) {
        await saveRefreshToken(newRefresh);
      }
      return true;
    } catch (_) {
      return false;
    } finally {
      _refreshing = false;
    }
  }

  static bool _refreshing = false;

  /// Refreshes the access token shortly before it expires, so normal requests
  /// never hit a 401 in the first place.
  static Future<void> _ensureFreshToken() async {
    final expiry = _accessTokenExpiry;
    if (expiry == null) return; // no exp claim — nothing to rotate
    if (expiry.isAfter(DateTime.now().add(const Duration(minutes: 5)))) return;
    await _refreshAccessToken();
  }

  static Future<String?> getRefreshToken() async {
    if (_cachedRefreshToken != null) return _cachedRefreshToken;
    final prefs = await _prefsInstance;
    _cachedRefreshToken = prefs.getString('refresh_token');
    return _cachedRefreshToken;
  }

  static Future<void> saveRefreshToken(String token) async {
    _cachedRefreshToken = token;
    final prefs = await _prefsInstance;
    await prefs.setString('refresh_token', token);
  }

  /// Renews the access token at startup when it has lapsed but a refresh token
  /// is still held, so an expired access token never forces a logout.
  static Future<void> ensureSession() async {
    final refresh = await getRefreshToken();
    if (refresh == null || refresh.isEmpty) return;
    await _ensureFreshToken();
  }

  static Future<String?> getToken() async {
    if (_cachedToken == null) {
      final prefs = await _prefsInstance;
      _cachedToken = prefs.getString('worker_token');
      _accessTokenExpiry = _cachedToken != null ? _jwtExpiry(_cachedToken!) : null;
    }
    return _cachedToken;
  }

  static Future<void> saveToken(String token) async {
    _cachedToken = token;
    _accessTokenExpiry = _jwtExpiry(token);
    final prefs = await _prefsInstance;
    await prefs.setString('worker_token', token);
  }

  static Future<void> saveWorkerData(Map<String, dynamic> data) async {
    final prefs = await _prefsInstance;
    await prefs.setString('worker_data', jsonEncode(data));
  }

  static Future<Map<String, dynamic>?> getWorkerData() async {
    final prefs = await _prefsInstance;
    final data = prefs.getString('worker_data');
    if (data != null) return jsonDecode(data);
    return null;
  }

  static bool? _cachedIsAdmin;

  static Future<bool> isNgoAdmin() async {
    final worker = await getWorkerData();
    if (worker == null) return false;
    final role = worker['role']?.toString().toLowerCase();
    final dept = worker['department']?.toString().toLowerCase();
    final admin = role == 'admin' || dept == 'ngo admin';
    _cachedIsAdmin = admin;
    return admin;
  }

  static bool isCachedNgoAdmin() => _cachedIsAdmin ?? false;

  static Future<void> clearAuth() async {
    _cachedToken = null;
    _cachedRefreshToken = null;
    _accessTokenExpiry = null;
    _cachedIsAdmin = null;
    final prefs = await _prefsInstance;
    await prefs.remove('refresh_token');
    await prefs.remove('worker_token');
    await prefs.remove('worker_data');
    final keys = prefs.getKeys().where((k) => k.startsWith('cache_')).toList();
    for (final k in keys) await prefs.remove(k);
  }

  static Future<void> saveLastLoginId(String loginId) async {
    final prefs = await _prefsInstance;
    await prefs.setString('last_login_id', loginId);
  }

  static Future<String?> getLastLoginId() async {
    final prefs = await _prefsInstance;
    return prefs.getString('last_login_id');
  }

  static Future<Map<String, String>> _headers() async {
    await _ensureFreshToken();
    final token = await getToken();
    return {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'ngrok-skip-browser-warning': 'true',
      if (token != null) 'Authorization': 'Bearer $token',
    };
  }

  static Future<Map<String, dynamic>> login(String identifier, String password) async {
    final res = await _post(
      Uri.parse('$baseUrl/auth/worker/login'),
      headers: {'Content-Type': 'application/json', 'ngrok-skip-browser-warning': 'true'},
      body: jsonEncode({'identifier': identifier, 'password': password, 'client': 'attendance'}),
      skipRefresh: true,
    );
    try {
      final body = jsonDecode(res.body);
      if (res.statusCode != 200) {
        throw Exception(body is Map ? (body['message'] ?? 'Login failed') : 'Login failed');
      }
      if (body is! Map<String, dynamic>) {
        throw Exception('Unexpected response from the server. Please contact admin.');
      }
      final token = body['token'];
      if (token is! String || token.isEmpty) {
        throw Exception(body['message']?.toString() ?? 'Login failed');
      }
      return body;
    } on FormatException {
      throw Exception('Server error (${res.statusCode}). Please contact admin.');
    }
  }

  static Future<Map<String, dynamic>> punchIn(String code, double lat, double lng, {String? punchMethod}) async {
    final body = {'code': code, 'latitude': lat, 'longitude': lng, if (punchMethod != null) 'punch_method': punchMethod};
    final res = await _post(
      Uri.parse('$baseUrl/attendance/punch-in'),
      headers: await _headers(),
      body: jsonEncode(body),
    );
    final resp = jsonDecode(res.body);
    if (res.statusCode != 200 && res.statusCode != 201) {
      throw Exception(resp['message'] ?? 'Punch in failed');
    }
    return resp;
  }

  static Future<Map<String, dynamic>> punchOut(double lat, double lng, {String? punchMethod}) async {
    final res = await _post(
      Uri.parse('$baseUrl/attendance/punch-out'),
      headers: await _headers(),
      body: jsonEncode({'latitude': lat, 'longitude': lng, if (punchMethod != null) 'punch_method': punchMethod}),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body['message'] ?? 'Punch out failed');
    return body;
  }

  static String _todayCacheKey() {
    final now = DateTime.now();
    final dateStr = '${now.year}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}';
    return 'cache_today_status_$dateStr';
  }

  static Future<Map<String, dynamic>?> getCachedTodayStatus() async {
    final prefs = await _prefsInstance;
    final data = prefs.getString(_todayCacheKey());
    if (data != null) return jsonDecode(data);
    return null;
  }

  static Future<void> _cacheTodayStatus(Map<String, dynamic> data) async {
    final prefs = await _prefsInstance;
    await prefs.setString(_todayCacheKey(), jsonEncode(data));
  }

  static Future<void> cacheTodayStatus(Map<String, dynamic> data) async {
    await _cacheTodayStatus(data);
  }

  static Future<Map<String, dynamic>> getTodayStatus() async {
    final res = await _get(
      Uri.parse('$baseUrl/attendance/today'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception('Failed to get status');
    await _cacheTodayStatus(body);
    return body;
  }

  static Future<List<dynamic>?> getCachedHistory() async {
    final prefs = await _prefsInstance;
    final data = prefs.getString('cache_history');
    if (data != null) return jsonDecode(data);
    return null;
  }

  static Future<void> _cacheHistory(List<dynamic> data) async {
    final prefs = await _prefsInstance;
    await prefs.setString('cache_history', jsonEncode(data));
  }

  static Future<List<dynamic>> getHistory() async {
    final res = await _get(
      Uri.parse('$baseUrl/attendance/history'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception('Failed to get history');
    final list = body is List ? body : [];
    await _cacheHistory(list);
    return list;
  }

  static Future<Map<String, dynamic>> applyLeave(Map<String, dynamic> data) async {
    final res = await _post(
      Uri.parse('$baseUrl/leaves/apply'),
      headers: await _headers(),
      body: jsonEncode(data),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 201) throw Exception(body['message'] ?? 'Failed to apply leave');
    return body;
  }

  // ---- Absence proofs (unauthorized-absence grace flow) ----
  static Future<Map<String, dynamic>> getAbsenceProofActionable({String? month}) async {
    final uri = Uri.parse('$baseUrl/absence-proofs/actionable'
        '${month != null ? '?month=$month' : ''}');
    final res = await _get(uri, headers: await _headers());
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to load absence proofs') : 'Failed to load absence proofs');
    return body is Map ? Map<String, dynamic>.from(body) : <String, dynamic>{};
  }

  static Future<Map<String, dynamic>> uploadAbsenceProof({
    required String date,
    required String proofBase64,
    String mimeType = 'image/jpeg',
    String? leaveId,
  }) async {
    final res = await _post(
      Uri.parse('$baseUrl/absence-proofs'),
      headers: await _headers(),
      body: jsonEncode({
        'date': date,
        'proof_base64': proofBase64,
        'mime_type': mimeType,
        if (leaveId != null) 'leave_id': leaveId,
      }),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 201) throw Exception(body['message'] ?? 'Failed to upload proof');
    return body;
  }

  static Future<List<dynamic>> getPendingAbsenceProofs() async {
    final res = await _get(
      Uri.parse('$baseUrl/absence-proofs/pending'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to fetch proofs') : 'Failed to fetch proofs');
    return (body is Map ? body['proofs'] : null) ?? [];
  }

  static Future<Map<String, dynamic>> reviewAbsenceProof(String id, String status, {String? remark}) async {
    final res = await _put(
      Uri.parse('$baseUrl/absence-proofs/$id/status'),
      headers: await _headers(),
      body: jsonEncode({'status': status, if (remark != null && remark.isNotEmpty) 'admin_remark': remark}),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to review proof') : 'Failed to review proof');
    return body is Map ? Map<String, dynamic>.from(body) : <String, dynamic>{};
  }

  static Future<Map<String, dynamic>> applyAdvance(String amount, String reason, {String type = 'advance'}) async {
    final res = await _post(
      Uri.parse(type == 'loan' ? '$baseUrl/loans/apply' : '$baseUrl/advances/apply'),
      headers: await _headers(),
      body: jsonEncode({'amount': amount, 'reason': reason, 'type': type}),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 201) throw Exception(body['message'] ?? 'Failed to apply $type');
    return body;
  }

  static Future<List<dynamic>> getMyLoans() async {
    final res = await _get(
      Uri.parse('$baseUrl/loans/my'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to fetch loans') : 'Failed to fetch loans');
    if (body is List) return body;
    return body['loans'] ?? [];
  }

  // ---- Admin: attendance codes ----
  static Future<List<dynamic>> getImpersonationCodes() async {
    final res = await _get(
      Uri.parse('$baseUrl/impersonation-codes'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to fetch codes') : 'Failed to fetch codes');
    return (body is Map ? body['codes'] : null) ?? [];
  }

  // ---- Admin: all workers attendance ----
  static Future<List<dynamic>> getAllAttendance() async {
    final res = await _get(
      Uri.parse('$baseUrl/attendance/all'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to fetch attendance') : 'Failed to fetch attendance');
    if (body is List) return body;
    return body['records'] ?? [];
  }

  // ---- Admin: workers list ----
  static Future<List<dynamic>> getAllWorkers() async {
    final res = await _get(
      Uri.parse('$baseUrl/workers'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to fetch workers') : 'Failed to fetch workers');
    if (body is List) return body;
    return body['workers'] ?? [];
  }

  // Selfie + geo-tagged punch for another employee (used from Help sheet).
  static Future<Map<String, dynamic>> hrSelfiePunch({
    required String workerId,
    required String type,
    required String selfieBase64,
    required String mimeType,
    required double latitude,
    required double longitude,
  }) async {
    final res = await _post(
      Uri.parse('$baseUrl/attendance/hr-selfie-punch'),
      headers: await _headers(),
      body: jsonEncode({
        'worker_id': workerId,
        'type': type,
        'selfie_base64': selfieBase64,
        'mime_type': mimeType,
        'latitude': latitude,
        'longitude': longitude,
      }),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200 && res.statusCode != 201) {
      throw Exception(body is Map ? (body['message'] ?? 'Punch failed') : 'Punch failed');
    }
    return body;
  }

  // Worker-safe: workers list (scope=all) and today's attendance for everyone.
  // Available to any authenticated worker — used by the Help sheet.
  static Future<List<dynamic>> getWorkersScopedAll() async {
    final res = await _get(
      Uri.parse('$baseUrl/workers?scope=all'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to fetch workers') : 'Failed to fetch workers');
    if (body is List) return body;
    return body['workers'] ?? [];
  }

  static Future<List<dynamic>> getTodayAllAttendance() async {
    final res = await _get(
      Uri.parse('$baseUrl/attendance/today-all'),
      headers: await _headers(),
    );
    final body = res.body.isEmpty ? null : jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to load today status') : 'Failed to load today status');
    return body is List ? body : <dynamic>[];
  }

  // ---- Admin: worker monthly attendance ----
  static Future<List<dynamic>> getWorkerMonthlyAttendance(String workerId, String month) async {
    final res = await _get(
      Uri.parse('$baseUrl/attendance/worker/$workerId?month=$month'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to fetch worker attendance') : 'Failed to fetch worker attendance');
    if (body is List) return body;
    return body['records'] ?? [];
  }

  // ---- Admin: create attendance record ----
  static Future<Map<String, dynamic>> createAttendance(Map<String, dynamic> payload) async {
    final res = await _post(
      Uri.parse('$baseUrl/attendance'),
      headers: await _headers(),
      body: jsonEncode(payload),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200 && res.statusCode != 201) {
      throw Exception(body is Map ? (body['message'] ?? 'Failed to add attendance') : 'Failed to add attendance');
    }
    return (body is Map ? (body['attendance'] ?? body) : body) as Map<String, dynamic>;
  }

  // ---- Admin: update attendance record ----
  static Future<Map<String, dynamic>> updateAttendance(String id, Map<String, dynamic> payload) async {
    final res = await _put(
      Uri.parse('$baseUrl/attendance/$id'),
      headers: await _headers(),
      body: jsonEncode(payload),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) {
      throw Exception(body is Map ? (body['message'] ?? 'Failed to update attendance') : 'Failed to update attendance');
    }
    return (body is Map ? (body['attendance'] ?? body) : body) as Map<String, dynamic>;
  }

  // ---- Admin: delete attendance record ----
  static Future<Map<String, dynamic>> deleteAttendance(String id) async {
    final res = await _delete(
      Uri.parse('$baseUrl/attendance/$id'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) {
      throw Exception(body is Map ? (body['message'] ?? 'Failed to delete attendance') : 'Failed to delete attendance');
    }
    return (body is Map ? (body['attendance'] ?? body) : body) as Map<String, dynamic>;
  }

  // ---- Admin: all leave requests ----
  static Future<List<dynamic>> getAllLeaves() async {
    final res = await _get(
      Uri.parse('$baseUrl/leaves'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to fetch leaves') : 'Failed to fetch leaves');
    if (body is List) return body;
    return body['leaves'] ?? [];
  }

  // ---- Admin: pending leave requests ----
  static Future<List<dynamic>> getPendingLeaves() async {
    final res = await _get(
      Uri.parse('$baseUrl/leaves/pending'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to fetch pending leaves') : 'Failed to fetch pending leaves');
    if (body is List) return body;
    return body['leaves'] ?? [];
  }

  static Future<Map<String, dynamic>> decideLeave(String id, String status, {String? remark}) async {
    final res = await _put(
      Uri.parse('$baseUrl/leaves/$id/status'),
      headers: await _headers(),
      body: jsonEncode({'status': status, if (remark != null) 'admin_remark': remark}),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to update leave') : 'Failed to update leave');
    return body is Map ? Map<String, dynamic>.from(body) : {};
  }

  // ---- Admin: pending advance requests ----
  static Future<List<dynamic>> getPendingLoans() async {
    final res = await _get(
      Uri.parse('$baseUrl/loans/pending'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to fetch pending advances') : 'Failed to fetch pending advances');
    if (body is List) return body;
    return body['loans'] ?? [];
  }

  static Future<Map<String, dynamic>> decideLoan(String id, String status, {double? monthlyDeduction, String? remark}) async {
    final res = await _put(
      Uri.parse('$baseUrl/loans/$id/decide'),
      headers: await _headers(),
      body: jsonEncode({
        'status': status,
        if (monthlyDeduction != null) 'monthly_deduction': monthlyDeduction,
        if (remark != null) 'hr_remark': remark,
      }),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body is Map ? (body['message'] ?? 'Failed to update advance') : 'Failed to update advance');
    return body is Map ? Map<String, dynamic>.from(body) : {};
  }

  static Future<Map<String, dynamic>?> getCachedProfile() async {
    final prefs = await _prefsInstance;
    final data = prefs.getString('cache_profile');
    if (data != null) return jsonDecode(data);
    return null;
  }

  static Future<void> _cacheProfile(Map<String, dynamic> data) async {
    final prefs = await _prefsInstance;
    await prefs.setString('cache_profile', jsonEncode(data));
  }

  static Future<Map<String, dynamic>> getMyProfile() async {
    final res = await _get(
      Uri.parse('$baseUrl/workers/me'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body['message'] ?? 'Failed to get profile');
    await _cacheProfile(body);
    return body;
  }

  static Future<Map<String, dynamic>> updateMyProfile(Map<String, dynamic> updates) async {
    final res = await _put(
      Uri.parse('$baseUrl/workers/me'),
      headers: await _headers(),
      body: jsonEncode(updates),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body['message'] ?? 'Failed to update profile');
    return body;
  }

  static Future<Map<String, dynamic>> submitProfileUpdateRequest(Map<String, dynamic> changes) async {
    final res = await _post(
      Uri.parse('$baseUrl/profile-update-requests'),
      headers: await _headers(),
      body: jsonEncode({'changes': changes}),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 201) throw Exception(body['message'] ?? 'Failed to submit request');
    return body;
  }

  static Future<List<dynamic>> getMyProfileUpdateRequests() async {
    final res = await _get(
      Uri.parse('$baseUrl/profile-update-requests/my'),
      headers: await _headers(),
    );
    if (res.statusCode != 200) throw Exception('Failed to get requests');
    return jsonDecode(res.body);
  }

  static Future<Map<String, dynamic>> updateMyEducation(List<Map<String, dynamic>> education) async {
    final res = await _put(
      Uri.parse('$baseUrl/workers/me/education'),
      headers: await _headers(),
      body: jsonEncode({'education': education}),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body['message'] ?? 'Failed to update education');
    return body;
  }

  static Future<List<dynamic>> getMyLeaves() async {
    final res = await _get(
      Uri.parse('$baseUrl/leaves/my'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception('Failed to get leaves');
    return body is List ? body : [];
  }

  static Future<void> registerFcmToken(String workerId, String token) async {
    final res = await _post(
      Uri.parse('$baseUrl/notifications/register-token'),
      headers: await _headers(),
      body: jsonEncode({
        'worker_id': workerId,
        'token': token,
        'device_type': 'flutter',
      }),
    );
    if (res.statusCode != 200) {
      final body = jsonDecode(res.body);
      throw Exception(body['message'] ?? 'Failed to register FCM token');
    }
  }

  static Future<List<dynamic>?> getCachedNotifications(String workerId) async {
    final prefs = await _prefsInstance;
    final data = prefs.getString('cache_notifications_$workerId');
    if (data != null) return jsonDecode(data);
    return null;
  }

  static Future<List<dynamic>> getNotifications(String workerId) async {
    final res = await _get(
      Uri.parse('$baseUrl/notifications/$workerId'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception('Failed to get notifications');
    final list = body is List ? body : [];
    final prefs = await _prefsInstance;
    await prefs.setString('cache_notifications_$workerId', jsonEncode(list));
    return list;
  }

  static Future<void> deleteNotification(String id) async {
    final res = await _delete(
      Uri.parse('$baseUrl/notifications/$id'),
      headers: await _headers(),
    );
    if (res.statusCode != 200) {
      final body = jsonDecode(res.body);
      throw Exception(body['message'] ?? 'Failed to delete notification');
    }
  }

  static Future<void> markNotificationRead(String id) async {
    final res = await _put(
      Uri.parse('$baseUrl/notifications/$id/read'),
      headers: await _headers(),
    );
    if (res.statusCode != 200) {
      final body = jsonDecode(res.body);
      throw Exception(body['message'] ?? 'Failed to mark as read');
    }
  }

  static Future<int> getCachedUnreadCount(String workerId) async {
    final prefs = await _prefsInstance;
    return prefs.getInt('cache_unread_$workerId') ?? 0;
  }

  static Future<int> getUnreadNotificationCount(String workerId) async {
    final res = await _get(
      Uri.parse('$baseUrl/notifications/$workerId/unread-count'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception('Failed to get unread count');
    final count = (body['count'] ?? 0) as int;
    final prefs = await _prefsInstance;
    await prefs.setInt('cache_unread_$workerId', count);
    return count;
  }

  static Future<void> sendTestNotification(String workerId) async {
    final res = await _post(
      Uri.parse('$baseUrl/notifications/test-send'),
      headers: await _headers(),
      body: jsonEncode({'worker_id': workerId}),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body['message'] ?? 'Failed to send test notification');
  }

  // ---- Onboarding API ----

  static Future<Map<String, dynamic>> checkOnboardingStatus() async {
    final res = await _get(
      Uri.parse('$baseUrl/onboarding/status'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception('Failed to check onboarding status');
    return body;
  }

  static Future<List<dynamic>> getOnboardingPolicies() async {
    final res = await _get(
      Uri.parse('$baseUrl/onboarding/policies'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception('Failed to get policies');
    return body is List ? body : [];
  }

  static Future<Map<String, dynamic>> uploadPhoto(String base64Photo, String mimeType) async {
    final res = await _post(
      Uri.parse('$baseUrl/onboarding/upload-photo'),
      headers: await _headers(),
      body: jsonEncode({'photo_base64': base64Photo, 'mime_type': mimeType}),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body['message'] ?? 'Failed to upload photo');
    return body;
  }

  static Future<Map<String, dynamic>> uploadDocument(String documentType, String fileBase64, String mimeType) async {
    final res = await _post(
      Uri.parse('$baseUrl/onboarding/upload-document'),
      headers: await _headers(),
      body: jsonEncode({'document_type': documentType, 'file_base64': fileBase64, 'mime_type': mimeType}),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body['message'] ?? 'Failed to upload document');
    return body;
  }

  static Future<Map<String, dynamic>> submitOnboarding({
    required Map<String, dynamic> personalDetails,
    required List<Map<String, dynamic>> education,
    required List<Map<String, dynamic>> family,
    required List<Map<String, dynamic>> references,
    List<Map<String, dynamic>> previousOrganizations = const [],
  }) async {
    final res = await _post(
      Uri.parse('$baseUrl/onboarding/submit'),
      headers: await _headers(),
      body: jsonEncode({
        'personal_details': personalDetails,
        'education': education,
        'family': family,
        'references': references,
        'previous_organizations': previousOrganizations,
      }),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception(body['message'] ?? 'Failed to submit onboarding');
    return body;
  }

  static Future<Map<String, dynamic>> getPrintProfile() async {
    final res = await _get(
      Uri.parse('$baseUrl/onboarding/print-profile'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception('Failed to get print profile');
    return body;
  }

  // ---- Salary / Expense Breakdown API ----

  static Future<Map<String, dynamic>?> getMySalaryBreakdown({int? year, int? month}) async {
    try {
      var path = '$baseUrl/salary/my-breakdown';
      if (year != null && month != null) path += '?year=$year&month=$month';
      final res = await _get(
        Uri.parse(path),
        headers: await _headers(),
      );
      if (res.statusCode != 200) return null;
      final body = jsonDecode(res.body);
      return body;
    } catch (_) {
      return null;
    }
  }

  // ---- Late-deduction rollback (admin) ----
  //
  // Payroll pools a month's late minutes into a deduction; when that figure is
  // wrong for a non-lateness reason (leave/proof approved late, bad punch, HR
  // correction) an admin can waive part or all of it for that worker+month.

  static Future<Map<String, dynamic>> getLateRollbackInfo(String workerId, String month) async {
    final res = await _get(
      Uri.parse('$baseUrl/salary/late-rollback/$workerId?month=$month'),
      headers: await _headers(),
    );
    if (res.statusCode == 200) {
      return jsonDecode(res.body) as Map<String, dynamic>;
    }

    // A bare (non-JSON) 404 is what an older backend answers — say so instead of
    // silently hiding the whole card.
    final raw = res.body.trim();
    var message = 'Could not load the late deduction (${res.statusCode})';
    if (raw.startsWith('{')) {
      try {
        final body = jsonDecode(raw);
        if (body is Map && body['message'] != null) message = body['message'].toString();
      } on FormatException {
        message = 'This server does not have the rollback feature yet — update the backend.';
      }
    } else {
      message = 'This server does not have the rollback feature yet — update the backend.';
    }
    throw Exception(message);
  }

  static Future<Map<String, dynamic>> setLateRollback(
    String workerId,
    String month,
    String reason,
  ) async {
    final res = await _put(
      Uri.parse('$baseUrl/salary/late-rollback/$workerId'),
      headers: await _headers(),
      body: jsonEncode({'month': month, 'reason': reason}),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) {
      throw Exception(body is Map ? (body['message'] ?? 'Failed to save rollback') : 'Failed to save rollback');
    }
    return (body is Map ? body : <String, dynamic>{}) as Map<String, dynamic>;
  }

  static Future<void> clearLateRollback(String workerId, String month) async {
    final res = await _delete(
      Uri.parse('$baseUrl/salary/late-rollback/$workerId?month=$month'),
      headers: await _headers(),
    );
    if (res.statusCode != 200) {
      final body = jsonDecode(res.body);
      throw Exception(body is Map ? (body['message'] ?? 'Failed to remove rollback') : 'Failed to remove rollback');
    }
  }

  // ---- Calendar API ----

  static Future<Map<String, dynamic>> getCalendar({int? year, int? month}) async {
    final now = DateTime.now();
    final y = year ?? now.year;
    final m = month ?? now.month;
    final res = await _get(
      Uri.parse('$baseUrl/calendar?year=$y&month=$m'),
      headers: await _headers(),
    );
    final body = jsonDecode(res.body);
    if (res.statusCode != 200) throw Exception('Failed to get calendar data');
    return body;
  }

  // ---- Sevak Library ----
  //
  // `/api/sevak-library` is authenticated with the same CRM JWT as the rest of
  // this app, so the ngo-admin session that reaches this screen can read and
  // action memberships without a separate login.

  /// A 401 here is usually an access token that lapsed mid-flight. `_send`
  /// already swapped it for a fresh one, so retrying once with the new token
  /// avoids a spurious "session expired" banner.
  static Future<http.Response> _sevakGet(
    String path, {
    Map<String, String>? query,
  }) async {
    Future<http.Response> once() async {
      final uri = Uri.parse('$baseUrl/sevak-library$path').replace(
        queryParameters: (query == null || query.isEmpty) ? null : query,
      );
      return _get(uri, headers: await _headers());
    }

    var res = await once();
    if (res.statusCode == 401) res = await once();
    return res;
  }

  static Future<http.Response> _sevakPost(String path, {Object? body}) async {
    Future<http.Response> once() async => _post(
          Uri.parse('$baseUrl/sevak-library$path'),
          headers: await _headers(),
          body: jsonEncode(body ?? const <String, dynamic>{}),
        );

    var res = await once();
    if (res.statusCode == 401) res = await once();
    return res;
  }

  static Future<http.Response> _sevakPut(String path, {Object? body}) async {
    Future<http.Response> once() async => _put(
          Uri.parse('$baseUrl/sevak-library$path'),
          headers: await _headers(),
          body: jsonEncode(body ?? const <String, dynamic>{}),
        );

    var res = await once();
    if (res.statusCode == 401) res = await once();
    return res;
  }

  static Future<http.Response> _sevakDelete(String path) async {
    Future<http.Response> once() async => _delete(
          Uri.parse('$baseUrl/sevak-library$path'),
          headers: await _headers(),
        );

    var res = await once();
    if (res.statusCode == 401) res = await once();
    return res;
  }

  static Map<String, dynamic> _sevakDecode(http.Response res, String fallback) {
    dynamic decoded;
    try {
      decoded = jsonDecode(res.body);
    } catch (_) {
      decoded = null;
    }
    final map = decoded is Map
        ? Map<String, dynamic>.from(decoded)
        : <String, dynamic>{};
    if (res.statusCode < 200 || res.statusCode >= 300) {
      final message = map['message']?.toString();
      throw ApiException(
        message == null || message.isEmpty ? fallback : message,
        statusCode: res.statusCode,
      );
    }
    return map;
  }

  static Map<String, dynamic> _sevakRow(http.Response res, String fallback) {
    final body = _sevakDecode(res, fallback);
    final data = body['data'];
    return data is Map
        ? Map<String, dynamic>.from(data)
        : <String, dynamic>{};
  }

  static Map<String, dynamic> _sevakData(http.Response res, String fallback) {
    final body = _sevakDecode(res, fallback);
    final data = body['data'];
    return data is Map
        ? Map<String, dynamic>.from(data)
        : <String, dynamic>{};
  }

  static Future<Map<String, dynamic>> getSevakDashboard() async {
    final res = await _sevakGet('/dashboard');
    return _sevakData(res, 'Could not load the library dashboard');
  }

  /// Returns the raw envelope: `{success, data, count, page, pageSize}`.
  static Future<Map<String, dynamic>> getSevakApplications({
    String? q,
    String? status,
    int page = 1,
    int limit = 200,
  }) async {
    final query = <String, String>{
      'page': '$page',
      'limit': '$limit',
    };
    if (q != null && q.trim().isNotEmpty) query['q'] = q.trim();
    if (status != null && status.isNotEmpty) query['status'] = status;
    final res = await _sevakGet('/applications', query: query);
    return _sevakDecode(res, 'Could not load library applications');
  }

  static Future<Map<String, dynamic>> getSevakApplication(String id) async {
    final res = await _sevakGet('/applications/$id');
    return _sevakData(res, 'Could not load this application');
  }

  /// Presigned document links, keyed `passport` / `identity` / `signature`.
  /// Missing documents come back as null. Links expire after an hour, so the
  /// detail sheet fetches them when it opens rather than caching them.
  static Future<Map<String, String?>> getSevakPhotoUrls(String id) async {
    final res = await _sevakGet('/applications/$id/photo-url');
    final body = _sevakDecode(res, 'Could not load application photos');
    final data = body['data'];
    if (data is! Map) return const {};
    return {
      for (final key in ['passport', 'identity', 'signature'])
        key: data[key]?.toString(),
    };
  }

  static Future<Map<String, dynamic>> verifySevakApplication(
    String id, {
    num discountAmount = 0,
  }) async {
    final res = await _sevakPost(
      '/applications/$id/verify',
      body: discountAmount > 0 ? {'discountAmount': discountAmount} : null,
    );
    return _sevakRow(res, 'Could not verify this payment');
  }

  static Future<Map<String, dynamic>> approveSevakApplication(String id) async {
    final res = await _sevakPost('/applications/$id/approve');
    return _sevakRow(res, 'Could not approve this membership');
  }

  static Future<Map<String, dynamic>> rejectSevakApplication(
    String id,
    String reason,
  ) async {
    final res = await _sevakPost(
      '/applications/$id/reject',
      body: {'reason': reason},
    );
    return _sevakRow(res, 'Could not reject this application');
  }

  static Future<Map<String, dynamic>> renewSevakApplication(
    String id, {
    required num fee,
    num discountAmount = 0,
    String? membershipType,
    required String transactionId,
    required String startDate,
  }) async {
    final res = await _sevakPost(
      '/applications/$id/renew',
      body: {
        'fee': fee,
        'discountAmount': discountAmount,
        if (membershipType != null && membershipType.isNotEmpty)
          'membershipType': membershipType,
        'transactionId': transactionId,
        'startDate': startDate,
      },
    );
    return _sevakRow(res, 'Could not renew this membership');
  }

  static Future<List<Map<String, dynamic>>> getSevakPlans() async {
    final res = await _sevakGet('/plans');
    final body = _sevakDecode(res, 'Could not load membership plans');
    final data = body['data'];
    if (data is! List) return const [];
    return data
        .whereType<Map>()
        .map((row) => Map<String, dynamic>.from(row))
        .toList();
  }

  /// Returns the email result (`{sent, error}`); approval stays valid even when
  /// the email fails.
  static Future<Map<String, dynamic>> sendSevakMembershipEmail(String id) async {
    final res = await _sevakPost('/applications/$id/emails/membership');
    return _sevakDecode(res, 'Membership issued, but the email could not be sent');
  }

  // ---- PG renters ---------------------------------------------------------

  static Future<List<Map<String, dynamic>>> listSevakPgRenters({
    String? status,
    String? q,
  }) async {
    final query = <String, String>{};
    if (status != null && status.isNotEmpty && status != 'all') {
      query['status'] = status;
    }
    if (q != null && q.trim().isNotEmpty) query['q'] = q.trim();
    final res = await _sevakGet('/pg/renters', query: query);
    final body = _sevakDecode(res, 'Could not load PG renters');
    final data = body['data'];
    if (data is! List) return const [];
    return data
        .whereType<Map>()
        .map((row) => Map<String, dynamic>.from(row))
        .toList();
  }

  static Future<Map<String, dynamic>> getSevakPgRenter(String id) async {
    final res = await _sevakGet('/pg/renters/$id');
    return _sevakData(res, 'Could not load this renter');
  }

  static Future<Map<String, dynamic>> createSevakPgRenter(
    Map<String, dynamic> values,
  ) async {
    final res = await _sevakPost('/pg/renters', body: values);
    return _sevakRow(res, 'Could not add this renter');
  }

  static Future<Map<String, dynamic>> updateSevakPgRenter(
    String id,
    Map<String, dynamic> values,
  ) async {
    final res = await _sevakPut('/pg/renters/$id', body: values);
    return _sevakRow(res, 'Could not save this renter');
  }

  static Future<void> deleteSevakPgRenter(String id) async {
    final res = await _sevakDelete('/pg/renters/$id');
    _sevakDecode(res, 'Could not delete this renter');
  }

  static Future<Map<String, dynamic>> collectSevakPgRent(
    String id,
    Map<String, dynamic> values,
  ) async {
    final res = await _sevakPost('/pg/renters/$id/rent', body: values);
    return _sevakRow(res, 'Could not collect this rent');
  }

  static Future<Map<String, dynamic>> checkoutSevakPgRenter(
    String id,
    Map<String, dynamic> values,
  ) async {
    final res = await _sevakPost('/pg/renters/$id/checkout', body: values);
    return _sevakRow(res, 'Could not check this renter out');
  }
}
