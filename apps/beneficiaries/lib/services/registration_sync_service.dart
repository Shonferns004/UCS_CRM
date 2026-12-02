import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:http/http.dart' as http;

import 'api_service.dart';
import 'fingerprint_service.dart';
import 'local_registration_store.dart';

class SyncProgress {
  final int current;
  final int total;
  final String name;

  const SyncProgress(this.current, this.total, this.name);
}

class SyncResult {
  final int synced;
  final int failed;
  final int skipped;
  final bool aborted;
  final String? abortReason;
  final List<String> errors;

  const SyncResult({
    this.synced = 0,
    this.failed = 0,
    this.skipped = 0,
    this.aborted = false,
    this.abortReason,
    this.errors = const [],
  });

  int get remaining => failed + skipped;
  bool get ok => !aborted && failed == 0 && skipped == 0;
}

/// Pushes the registrations saved on the phone to the server.
///
/// The whole batch is resume-safe: every sub-step (beneficiary row, each
/// fingerprint, the photo, each document) is written back to disk as soon as
/// it succeeds, so a retry never creates a second beneficiary and never
/// re-uploads a document that already landed.
class RegistrationSyncService {
  static bool _running = false;

  static bool get isRunning => _running;

  static List<String>? _templateCache;
  static DateTime? _templateCacheAt;
  static const Duration _templateTtl = Duration(minutes: 30);

  /// Enrolled fingerprint templates, cached across pages. The registration form
  /// is opened once per person, so without this every open would download the
  /// whole biometric DB again.
  static Future<List<String>> cachedTemplates({bool force = false}) async {
    final now = DateTime.now();
    final cached = _templateCache;
    final at = _templateCacheAt;
    if (!force &&
        cached != null &&
        at != null &&
        now.difference(at) < _templateTtl) {
      return List<String>.of(cached);
    }

    final fetched = await _loadKnownTemplates();
    if (fetched.isNotEmpty) {
      _templateCache = fetched;
      _templateCacheAt = now;
      return List<String>.of(fetched);
    }
    // Fetch failed (offline / slow): a stale cache is still better than no
    // duplicate check at all.
    if (cached != null) return List<String>.of(cached);
    return <String>[];
  }

  static Future<SyncResult> syncAll({
    void Function(SyncProgress progress)? onProgress,
    bool Function()? isCancelled,
    List<String>? onlyIds,
  }) async {
    if (_running) {
      return const SyncResult(
        aborted: true,
        abortReason: 'Sync is already running',
      );
    }
    _running = true;
    try {
      var records = await LocalRegistrationStore.listPending();
      if (onlyIds != null && onlyIds.isNotEmpty) {
        final ids = onlyIds.toSet();
        records = records.where((r) => ids.contains(r.localId)).toList();
      }

      final total = records.length;
      if (total == 0) return const SyncResult();

      // One download for the whole batch instead of one per fingerprint scan.
      final knownTemplates = await cachedTemplates(force: true);

      var synced = 0;
      var failed = 0;
      var skipped = 0;
      var consecutiveNetworkFailures = 0;
      var index = 0;
      final errors = <String>[];

      for (final light in records) {
        index++;
        if (isCancelled?.call() == true) {
          return SyncResult(
            synced: synced,
            failed: failed,
            skipped: skipped,
            aborted: true,
            abortReason: 'Cancelled',
            errors: errors,
          );
        }

        // listPending() is metadata-only; pull the heavy payload for this one
        // record now so the phone never holds the whole batch in memory.
        final record = await LocalRegistrationStore.load(light.localId);
        if (record == null) {
          skipped++;
          continue;
        }

        final label =
            record.fullName.trim().isEmpty ? 'Beneficiary' : record.fullName;
        onProgress?.call(SyncProgress(index, total, label));

        // Already flagged as a duplicate earlier: it only goes away when the
        // operator deletes it, so do not re-run the matcher on every sync.
        if (record.status == 'duplicate' &&
            (onlyIds == null || onlyIds.isEmpty)) {
          skipped++;
          continue;
        }

        // Only check an untouched record: once the beneficiary row exists, its
        // own fingerprints are on the server and would look like duplicates.
        if (record.serverId == null &&
            record.doneFingers.isEmpty &&
            knownTemplates.isNotEmpty) {
          final match = await _findDuplicate(record, knownTemplates);
          if (match != null) {
            record.status = 'duplicate';
            record.lastError =
                'Fingerprint pehle se registered hai${match.isEmpty ? '' : ' ($match)'}';
            record.attempts += 1;
            try {
              await LocalRegistrationStore.saveMeta(record);
            } catch (_) {}
            skipped++;
            errors.add('$label — ${record.lastError}');
            continue;
          }
          knownTemplates.addAll(
            record.fingerprints
                .map((f) => (f['template_b64'] ?? '').toString())
                .where((t) => t.isNotEmpty),
          );
        }

        try {
          await _syncOne(record);
          synced++;
          consecutiveNetworkFailures = 0;
        } catch (e) {
          failed++;
          record.attempts += 1;
          record.status = 'failed';
          record.lastError = _clean(e);
          try {
            await LocalRegistrationStore.saveMeta(record);
          } catch (_) {}
          errors.add('$label — ${record.lastError}');

          if (_isAuthError(e)) {
            return SyncResult(
              synced: synced,
              failed: failed,
              skipped: skipped,
              aborted: true,
              abortReason: 'Session expired. Please log in again.',
              errors: errors,
            );
          }

          consecutiveNetworkFailures =
              _isNetworkError(e) ? consecutiveNetworkFailures + 1 : 0;
          if (consecutiveNetworkFailures >= 3) {
            return SyncResult(
              synced: synced,
              failed: failed,
              skipped: skipped,
              aborted: true,
              abortReason: 'Network reachable nahi hai. Baaki records phone pe safe hain.',
              errors: errors,
            );
          }
        }
      }

      return SyncResult(
        synced: synced,
        failed: failed,
        skipped: skipped,
        errors: errors,
      );
    } finally {
      _running = false;
    }
  }

  // ---------------------------------------------------------------- per record

  static Future<void> _syncOne(PendingRegistration record) async {
    final saves = _SaveQueue();

    // 1. Beneficiary row. `client_sync_id` makes this call idempotent, so a
    //    timeout after the server committed still returns the same row.
    if (record.serverId == null) {
      final body = Map<String, dynamic>.from(record.body);
      body['client_sync_id'] = record.localId;

      final result = await _retry(
        () => ApiService.post(
          '/beneficiaries',
          body: body,
          timeout: const Duration(seconds: 45),
        ),
      );

      final created = Map<String, dynamic>.from(
        (result['beneficiary'] as Map?) ?? const {},
      );
      final id = (created['id'] as num?)?.toInt();
      if (id == null) {
        throw Exception('Server did not return a beneficiary id');
      }
      record.serverId = id;
      record.beneficiaryCode = created['beneficiary_code']?.toString();
      await LocalRegistrationStore.saveMeta(record);
    }

    final id = record.serverId!;

    // 2. Everything else in parallel — three at a time keeps the tunnel busy
    //    without hammering it.
    final tasks = <Future<void> Function()>[];

    for (final finger in record.fingerprints) {
      final position = (finger['finger_position'] ?? '').toString();
      if (record.doneFingers.contains(position)) continue;
      tasks.add(() async {
        await _retry(
          () => ApiService.post(
            '/biometrics/enroll',
            body: {'beneficiary_id': id, ...finger},
            timeout: const Duration(seconds: 90),
          ),
        );
        if (position.isNotEmpty) record.doneFingers.add(position);
        await saves.persist(record);
      });
    }

    if (!record.photoDone && (record.photoBase64 ?? '').isNotEmpty) {
      tasks.add(() async {
        await _retry(
          () => ApiService.post(
            '/beneficiaries/$id/photo',
            body: {
              'file_base64': record.photoBase64,
              'mime_type': 'image/jpeg',
            },
            timeout: const Duration(seconds: 120),
          ),
        );
        record.photoDone = true;
        await saves.persist(record);
      });
    }

    for (final doc in record.docs) {
      if (record.doneDocs.contains(doc.trackKey)) continue;
      tasks.add(() async {
        await _retry(
          () => ApiService.post(
            '/beneficiaries/$id/documents',
            body: doc.toUploadJson(),
            timeout: const Duration(seconds: 120),
          ),
        );
        record.doneDocs.add(doc.trackKey);
        await saves.persist(record);
      });
    }

    final taskErrors = <Object>[];
    await _runPooled(tasks, 3, taskErrors);
    await saves.drain();
    if (taskErrors.isNotEmpty) throw taskErrors.first;

    record.status = 'synced';
    record.lastError = null;
    await LocalRegistrationStore.archive(record);
  }

  // ------------------------------------------------------------------- helpers

  static Future<List<String>> _loadKnownTemplates() async {
    try {
      final result = await ApiService.get(
        '/biometrics/templates',
        timeout: const Duration(seconds: 60),
      );
      final raw = (result['templates'] as List?) ?? const [];
      return raw
          .whereType<Map>()
          .map((e) => (e['template'] ?? '').toString())
          .where((t) => t.isNotEmpty)
          .toList();
    } catch (_) {
      // Offline / slow endpoint: sync still runs, it just cannot flag
      // duplicates this time.
      return const [];
    }
  }

  /// Returns a short identifier for the existing record when one of the
  /// record's fingerprints already lives on the server.
  static Future<String?> _findDuplicate(
    PendingRegistration record,
    List<String> knownTemplates,
  ) async {
    if (knownTemplates.isEmpty) return null;
    for (final finger in record.fingerprints) {
      final template = (finger['template_b64'] ?? '').toString();
      if (template.isEmpty) continue;
      try {
        final result = await FingerprintService.sourceafisIdentify(
          template,
          knownTemplates,
        );
        final matches = (result['matches'] as List?) ?? const [];
        if (matches.isEmpty) continue;
        final first = matches.first;
        if (first is Map) {
          final id = first['beneficiary_id'] ?? first['beneficiaryId'] ?? first['id'];
          if (id != null && id.toString().isNotEmpty) return id.toString();
        }
        return 'existing';
      } catch (_) {
        // Native matcher unavailable — do not block the sync over it.
        return null;
      }
    }
    return null;
  }

  static Future<Map<String, dynamic>> _retry(
    Future<Map<String, dynamic>> Function() call, {
    int attempts = 2,
  }) async {
    Object? last;
    for (var i = 0; i < attempts; i++) {
      try {
        return await call();
      } catch (e) {
        last = e;
        if (_isAuthError(e)) rethrow;
        if (i < attempts - 1) {
          await Future<void>.delayed(const Duration(milliseconds: 600));
        }
      }
    }
    throw last ?? Exception('Request failed');
  }

  static Future<void> _runPooled(
    List<Future<void> Function()> tasks,
    int limit,
    List<Object> errors,
  ) async {
    if (tasks.isEmpty) return;
    final size = min(limit, tasks.length);
    var cursor = 0;

    Future<void> worker() async {
      while (true) {
        final i = cursor++;
        if (i >= tasks.length) return;
        try {
          await tasks[i]();
        } catch (e) {
          errors.add(e);
        }
      }
    }

    await Future.wait(List.generate(size, (_) => worker()));
  }

  static String _clean(Object error) {
    final text = error.toString();
    if (text.startsWith('Exception: ')) return text.substring(11);
    return text;
  }

  static bool _isAuthError(Object error) {
    final text = error.toString().toLowerCase();
    return text.contains('401') ||
        text.contains('invalid token') ||
        text.contains('no token') ||
        text.contains('unauthorized');
  }

  static bool _isNetworkError(Object error) {
    if (error is SocketException ||
        error is TimeoutException ||
        error is http.ClientException) {
      return true;
    }
    final text = error.toString().toLowerCase();
    return text.contains('socketexception') ||
        text.contains('failed host lookup') ||
        text.contains('connection refused') ||
        text.contains('connection closed') ||
        text.contains('network is unreachable') ||
        text.contains('timed out') ||
        text.contains('clientexception');
  }
}

/// Serializes the per-record disk writes that happen while uploads run in
/// parallel, so two completions can never interleave a half-written file.
class _SaveQueue {
  Future<void> _chain = Future<void>.value();

  Future<void> persist(PendingRegistration record) {
    _chain = _chain
        .then((_) => LocalRegistrationStore.saveMeta(record))
        .catchError((Object _) {});
    return _chain;
  }

  Future<void> drain() => _chain;
}
