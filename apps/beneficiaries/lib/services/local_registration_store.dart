import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:path_provider/path_provider.dart';

/// One document that still has to be uploaded when the record syncs.
class PendingDocData {
  final String documentType;
  final String fileBase64;
  final String mimeType;
  final String fileName;

  /// Local-only identifier. Aadhaar front and back share the same
  /// `document_type` on the server, so `done_docs` needs a finer key to know
  /// which side still has to be uploaded.
  final String key;

  const PendingDocData({
    required this.documentType,
    required this.fileBase64,
    this.mimeType = 'image/jpeg',
    this.fileName = 'scanned_document.jpg',
    this.key = '',
  });

  String get trackKey => key.isNotEmpty ? key : documentType;

  Map<String, dynamic> toJson() => {
        'document_type': documentType,
        'file_base64': fileBase64,
        'mime_type': mimeType,
        'file_name': fileName,
        'key': trackKey,
      };

  /// Body for `POST /beneficiaries/:id/documents`. `key` stays on the phone —
  /// the server does not know that column.
  Map<String, dynamic> toUploadJson() => {
        'document_type': documentType,
        'file_base64': fileBase64,
        'mime_type': mimeType,
        'file_name': fileName,
      };

  factory PendingDocData.fromJson(Map<String, dynamic> json) {
    final type = (json['document_type'] ?? '').toString();
    final key = (json['key'] ?? '').toString();
    return PendingDocData(
      documentType: type,
      fileBase64: (json['file_base64'] ?? '').toString(),
      mimeType: (json['mime_type'] ?? 'image/jpeg').toString(),
      fileName: (json['file_name'] ?? 'scanned_document.jpg').toString(),
      key: key.isEmpty ? type : key,
    );
  }
}

/// A beneficiary that was registered on the phone and is waiting to be pushed
/// to the server by the "Sync Now" button.
///
/// Storage is split into two files per record:
///   `<id>.json`       – the heavy payload (photos / documents / fingerprints)
///   `<id>.meta.json`  – the small mutable state (sync progress, server id, ...)
///
/// The pending list only reads the meta files, so 50+ registrations never load
/// hundreds of MB of base64 into memory at once. Everything is written to the
/// app documents directory, which survives app restarts and phone reboots.
class PendingRegistration {
  final String localId;
  final String createdAt;
  final Map<String, dynamic> body;
  final String? photoBase64;
  final List<PendingDocData> docs;
  final List<Map<String, dynamic>> fingerprints;
  final String fullName;
  final String mobile;

  String status; // pending | syncing | failed | duplicate | synced
  int? serverId;
  String? beneficiaryCode;
  final List<String> doneFingers;
  bool photoDone;
  final List<String> doneDocs;
  int attempts;
  String? lastError;

  PendingRegistration({
    required this.localId,
    required this.createdAt,
    required this.body,
    this.photoBase64,
    this.docs = const [],
    this.fingerprints = const [],
    this.fullName = '',
    this.mobile = '',
    this.status = 'pending',
    this.serverId,
    this.beneficiaryCode,
    List<String>? doneFingers,
    this.photoDone = false,
    List<String>? doneDocs,
    this.attempts = 0,
    this.lastError,
  })  : doneFingers = doneFingers ?? <String>[],
        doneDocs = doneDocs ?? <String>[];

  bool get isPending =>
      status == 'pending' ||
      status == 'failed' ||
      status == 'syncing' ||
      status == 'duplicate';

  /// Full payload + state (legacy/single-file format).
  Map<String, dynamic> toJson() => {
        'local_id': localId,
        'created_at': createdAt,
        'body': body,
        'photo_base64': photoBase64,
        'docs': docs.map((d) => d.toJson()).toList(),
        'fingerprints': fingerprints,
        'full_name': fullName,
        'mobile': mobile,
        'status': status,
        'server_id': serverId,
        'beneficiary_code': beneficiaryCode,
        'done_fingers': doneFingers,
        'photo_done': photoDone,
        'done_docs': doneDocs,
        'attempts': attempts,
        'last_error': lastError,
      };

  /// Small state file written during sync.
  Map<String, dynamic> toMetaJson() => {
        'local_id': localId,
        'created_at': createdAt,
        'full_name': fullName,
        'mobile': mobile,
        'status': status,
        'server_id': serverId,
        'beneficiary_code': beneficiaryCode,
        'done_fingers': doneFingers,
        'photo_done': photoDone,
        'done_docs': doneDocs,
        'attempts': attempts,
        'last_error': lastError,
      };

  factory PendingRegistration.fromJson(Map<String, dynamic> json) {
    final rawDocs = (json['docs'] as List?) ?? const [];
    final rawFingers = (json['fingerprints'] as List?) ?? const [];
    final rawBody = json['body'];
    return PendingRegistration(
      localId: (json['local_id'] ?? '').toString(),
      createdAt: (json['created_at'] ?? '').toString(),
      body: rawBody is Map
          ? Map<String, dynamic>.from(rawBody)
          : <String, dynamic>{},
      photoBase64: json['photo_base64']?.toString(),
      docs: rawDocs
          .whereType<Map>()
          .map((d) => PendingDocData.fromJson(Map<String, dynamic>.from(d)))
          .toList(),
      fingerprints: rawFingers
          .whereType<Map>()
          .map((f) => Map<String, dynamic>.from(f))
          .toList(),
      fullName: (json['full_name'] ?? '').toString(),
      mobile: (json['mobile'] ?? '').toString(),
      status: (json['status'] ?? 'pending').toString(),
      serverId: (json['server_id'] as num?)?.toInt(),
      beneficiaryCode: json['beneficiary_code']?.toString(),
      doneFingers: ((json['done_fingers'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(),
      photoDone: json['photo_done'] == true,
      doneDocs: ((json['done_docs'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(),
      attempts: (json['attempts'] as num?)?.toInt() ?? 0,
      lastError: json['last_error']?.toString(),
    );
  }

  /// Copies the mutable sync state from a meta file onto the payload record.
  void applyMeta(Map<String, dynamic> meta) {
    final state = PendingRegistration.fromJson(meta);
    status = state.status;
    serverId = state.serverId;
    beneficiaryCode = state.beneficiaryCode;
    doneFingers
      ..clear()
      ..addAll(state.doneFingers);
    photoDone = state.photoDone;
    doneDocs
      ..clear()
      ..addAll(state.doneDocs);
    attempts = state.attempts;
    lastError = state.lastError;
  }
}

class LocalRegistrationStore {
  static const String _folderName = 'pending_registrations';
  static const String _summaryFile = 'synced_registrations.json';
  static const String _metaSuffix = '.meta.json';
  static const int _summaryLimit = 200;

  static Directory? _dirCache;

  static Future<Directory> _dir() async {
    final cached = _dirCache;
    if (cached != null) return cached;
    final base = await getApplicationDocumentsDirectory();
    final dir = Directory(
      '${base.path}${Platform.pathSeparator}$_folderName',
    );
    if (!await dir.exists()) {
      await dir.create(recursive: true);
    }
    _dirCache = dir;
    return dir;
  }

  static String newId() {
    final micros = DateTime.now().microsecondsSinceEpoch.toRadixString(36);
    final rand = Random().nextInt(0xFFFFFF).toRadixString(36).padLeft(4, '0');
    return '$micros-$rand';
  }

  static File _payloadFile(Directory dir, String id) =>
      File('${dir.path}${Platform.pathSeparator}$id.json');

  static File _metaFile(Directory dir, String id) =>
      File('${dir.path}${Platform.pathSeparator}$id$_metaSuffix');

  static Future<void> _writeJson(File target, Map<String, dynamic> data) async {
    final tmp = File('${target.path}.tmp');
    await tmp.writeAsString(jsonEncode(data), flush: true);
    try {
      await tmp.rename(target.path);
    } catch (_) {
      // Windows refuses a rename over an existing file.
      if (await target.exists()) await target.delete();
      await tmp.rename(target.path);
    }
  }

  /// Registration time: writes the heavy payload and the small meta file.
  static Future<void> save(PendingRegistration record) async {
    final dir = await _dir();
    await _writeJson(_payloadFile(dir, record.localId), record.toJson());
    await _writeJson(_metaFile(dir, record.localId), record.toMetaJson());
  }

  /// Sync time: only the small state file is rewritten on every step.
  static Future<void> saveMeta(PendingRegistration record) async {
    final dir = await _dir();
    await _writeJson(_metaFile(dir, record.localId), record.toMetaJson());
  }

  /// Light records for the pending list: state only, no photos/documents.
  static Future<List<PendingRegistration>> listPending() async {
    final dir = await _dir();
    final entries = <String, PendingRegistration>{};
    final legacy = <PendingRegistration>[];
    final metaIds = <String>{};

    await for (final entity in dir.list()) {
      if (entity is! File || !entity.path.endsWith(_metaSuffix)) continue;
      try {
        final decoded = jsonDecode(await entity.readAsString());
        if (decoded is! Map) continue;
        final light = PendingRegistration.fromJson(
          Map<String, dynamic>.from(decoded),
        );
        if (light.localId.isEmpty || !light.isPending) continue;
        entries[light.localId] = light;
        metaIds.add(light.localId);
      } catch (_) {
        // A corrupt meta file is skipped.
      }
    }

    // Legacy records written before the split have no meta file.
    await for (final entity in dir.list()) {
      if (entity is! File || !entity.path.endsWith('.json')) continue;
      if (entity.path.endsWith(_metaSuffix)) continue;
      if (entity.path.endsWith(_summaryFile)) continue;
      final name = entity.uri.pathSegments.last;
      final id = name.substring(0, name.length - '.json'.length);
      if (metaIds.contains(id)) continue;
      try {
        final decoded = jsonDecode(await entity.readAsString());
        if (decoded is! Map) continue;
        final record = PendingRegistration.fromJson(
          Map<String, dynamic>.from(decoded),
        );
        if (record.localId.isEmpty || !record.isPending) continue;
        entries[record.localId] = record;
        legacy.add(record);
      } catch (_) {
        // A corrupt record is skipped instead of blocking the queue.
      }
    }

    // Migrate legacy single-file records to the split format.
    for (final record in legacy) {
      try {
        await saveMeta(record);
      } catch (_) {}
    }

    final records = entries.values.toList()
      ..sort((a, b) => a.createdAt.compareTo(b.createdAt));
    return records;
  }

  /// Full record (payload merged with the latest sync state).
  static Future<PendingRegistration?> load(String id) async {
    final dir = await _dir();
    final payloadFile = _payloadFile(dir, id);
    final metaFile = _metaFile(dir, id);

    Map<String, dynamic>? payload;
    Map<String, dynamic>? meta;

    try {
      if (await payloadFile.exists()) {
        final decoded = jsonDecode(await payloadFile.readAsString());
        if (decoded is Map) payload = Map<String, dynamic>.from(decoded);
      }
    } catch (_) {}

    try {
      if (await metaFile.exists()) {
        final decoded = jsonDecode(await metaFile.readAsString());
        if (decoded is Map) meta = Map<String, dynamic>.from(decoded);
      }
    } catch (_) {}

    if (payload == null && meta == null) return null;
    final record = PendingRegistration.fromJson(payload ?? meta!);
    if (payload != null && meta != null) record.applyMeta(meta);
    return record;
  }

  static Future<int> pendingCount() async {
    final dir = await _dir();
    final metaIds = <String>{};
    var count = 0;

    await for (final entity in dir.list()) {
      if (entity is! File || !entity.path.endsWith(_metaSuffix)) continue;
      final name = entity.uri.pathSegments.last;
      metaIds.add(name.substring(0, name.length - _metaSuffix.length));
      count++;
    }

    // Legacy records without a meta file still count.
    await for (final entity in dir.list()) {
      if (entity is! File || !entity.path.endsWith('.json')) continue;
      if (entity.path.endsWith(_metaSuffix)) continue;
      if (entity.path.endsWith(_summaryFile)) continue;
      final name = entity.uri.pathSegments.last;
      final id = name.substring(0, name.length - '.json'.length);
      if (!metaIds.contains(id)) count++;
    }

    return count;
  }

  static Future<void> delete(String id) async {
    final dir = await _dir();
    for (final file in [_payloadFile(dir, id), _metaFile(dir, id)]) {
      try {
        if (await file.exists()) await file.delete();
      } catch (_) {}
    }
  }

  /// Removes the heavy payload from the phone once a record reached the
  /// server, keeping a small summary so the operator can still see the
  /// beneficiary code that was assigned.
  static Future<void> archive(PendingRegistration record) async {
    try {
      final dir = await _dir();
      final file = File('${dir.path}${Platform.pathSeparator}$_summaryFile');
      List<dynamic> current = const [];
      if (await file.exists()) {
        try {
          final decoded = jsonDecode(await file.readAsString());
          if (decoded is List) current = decoded;
        } catch (_) {}
      }
      current.add({
        'local_id': record.localId,
        'full_name': record.fullName,
        'mobile': record.mobile,
        'beneficiary_code': record.beneficiaryCode,
        'synced_at': DateTime.now().toIso8601String(),
      });
      if (current.length > _summaryLimit) {
        current = current.sublist(current.length - _summaryLimit);
      }
      await file.writeAsString(jsonEncode(current), flush: true);
    } catch (_) {}
    await delete(record.localId);
  }

  static Future<List<Map<String, dynamic>>> syncedSummaries() async {
    final dir = await _dir();
    final file = File('${dir.path}${Platform.pathSeparator}$_summaryFile');
    if (!await file.exists()) return const [];
    try {
      final decoded = jsonDecode(await file.readAsString());
      if (decoded is! List) return const [];
      return decoded
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList()
          .reversed
          .toList();
    } catch (_) {
      return const [];
    }
  }

  static Future<void> clearSynced() async {
    final dir = await _dir();
    final file = File('${dir.path}${Platform.pathSeparator}$_summaryFile');
    try {
      if (await file.exists()) await file.delete();
    } catch (_) {}
  }
}
