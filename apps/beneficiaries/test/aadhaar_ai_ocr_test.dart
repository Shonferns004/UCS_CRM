import 'dart:typed_data';

import 'package:beneficiaries/services/aadhaar_ai_ocr.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;

Uint8List _stripes({int blur = 0}) {
  final image = img.Image(width: 480, height: 320);
  for (var y = 0; y < image.height; y++) {
    for (var x = 0; x < image.width; x++) {
      final on = ((x ~/ 6) + (y ~/ 6)) % 2 == 0;
      final v = on ? 0 : 255;
      image.setPixelRgb(x, y, v, v, v);
    }
  }
  final out = blur == 0 ? image : img.gaussianBlur(image, radius: blur);
  return Uint8List.fromList(img.encodeJpg(out, quality: 90));
}

void main() {
  group('shouldUseAi', () {
    const sharp = 500.0;

    test('asks AI when every core field was found on a crisp photo', () {
      expect(
        AadhaarAiOcr.shouldUseAi(
          localFailed: false,
          foundFields: 4,
          expectedFields: 4,
          textLength: 400,
          sharpness: sharp,
        ),
        isFalse,
      );
    });

    test('asks AI when a core field is missing', () {
      expect(
        AadhaarAiOcr.shouldUseAi(
          localFailed: false,
          foundFields: 3,
          expectedFields: 4,
          textLength: 400,
          sharpness: sharp,
        ),
        isTrue,
      );
    });

    test('asks AI when the photo is blurred', () {
      expect(
        AadhaarAiOcr.shouldUseAi(
          localFailed: false,
          foundFields: 4,
          expectedFields: 4,
          textLength: 400,
          sharpness: AadhaarAiOcr.blurThreshold - 1,
        ),
        isTrue,
      );
    });

    test('asks AI when ML Kit barely saw any text', () {
      expect(
        AadhaarAiOcr.shouldUseAi(
          localFailed: false,
          foundFields: 4,
          expectedFields: 4,
          textLength: AadhaarAiOcr.minReadableChars - 1,
          sharpness: sharp,
        ),
        isTrue,
      );
    });

    test('asks AI when the on-device pass threw', () {
      expect(
        AadhaarAiOcr.shouldUseAi(
          localFailed: true,
          foundFields: 0,
          expectedFields: 4,
          textLength: 0,
          sharpness: sharp,
        ),
        isTrue,
      );
    });
  });

  test('sharpness separates a crisp frame from a blurred one', () {
    final crisp = AadhaarAiOcr.sharpnessOf(_stripes());
    final blurred = AadhaarAiOcr.sharpnessOf(_stripes(blur: 6));

    expect(crisp, greaterThan(blurred));
    expect(blurred, lessThan(AadhaarAiOcr.blurThreshold));
  });
}
