import 'package:beneficiaries/services/local_registration_store.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('PendingRegistration survives a JSON round trip', () {
    final record = PendingRegistration(
      localId: 'abc-123',
      createdAt: '2026-01-01T10:00:00.000',
      body: {'full_name': 'Sunita Devi', 'mobile': '9999999999'},
      photoBase64: 'photo-data',
      docs: const [
        PendingDocData(
          documentType: 'aadhaar_card',
          fileBase64: 'front-data',
          key: 'aadhaar_front',
        ),
        PendingDocData(
          documentType: 'aadhaar_card',
          fileBase64: 'back-data',
          key: 'aadhaar_back',
        ),
      ],
      fingerprints: const [
        {
          'finger_position': 'RIGHT_THUMB',
          'template_b64': 'template-data',
        },
      ],
      fullName: 'Sunita Devi',
      mobile: '9999999999',
    );

    final restored = PendingRegistration.fromJson(record.toJson());

    expect(restored.localId, 'abc-123');
    expect(restored.body['full_name'], 'Sunita Devi');
    expect(restored.photoBase64, 'photo-data');
    expect(restored.fingerprints.single['template_b64'], 'template-data');
    expect(restored.isPending, isTrue);
    expect(restored.photoDone, isFalse);
    expect(restored.status, 'pending');
  });

  test('both Aadhaar sides keep their own upload key', () {
    final record = PendingRegistration(
      localId: 'abc-456',
      createdAt: '2026-01-01T10:00:00.000',
      body: const {},
      docs: const [
        PendingDocData(
          documentType: 'aadhaar_card',
          fileBase64: 'front-data',
          key: 'aadhaar_front',
        ),
        PendingDocData(
          documentType: 'aadhaar_card',
          fileBase64: 'back-data',
          key: 'aadhaar_back',
        ),
      ],
    );

    final restored = PendingRegistration.fromJson(record.toJson());

    expect(restored.docs.map((d) => d.trackKey), [
      'aadhaar_front',
      'aadhaar_back',
    ]);
    // The local key must never leak into the server request.
    expect(restored.docs.first.toUploadJson().containsKey('key'), isFalse);
    expect(restored.docs.first.toUploadJson()['file_base64'], 'front-data');
  });

  test('sync progress flags survive a round trip', () {
    final record = PendingRegistration(
      localId: 'abc-789',
      createdAt: '2026-01-01T10:00:00.000',
      body: const {},
      status: 'failed',
    );
    record.serverId = 42;
    record.beneficiaryCode = 'BSCT-000412';
    record.photoDone = true;
    record.doneFingers.add('RIGHT_THUMB');
    record.doneDocs.add('aadhaar_front');
    record.lastError = 'timeout';

    final restored = PendingRegistration.fromJson(record.toJson());

    expect(restored.serverId, 42);
    expect(restored.beneficiaryCode, 'BSCT-000412');
    expect(restored.photoDone, isTrue);
    expect(restored.doneFingers, ['RIGHT_THUMB']);
    expect(restored.doneDocs, ['aadhaar_front']);
    expect(restored.lastError, 'timeout');
    expect(restored.isPending, isTrue);
  });
}
