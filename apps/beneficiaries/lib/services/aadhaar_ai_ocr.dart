import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;

import '../core/utils/photo_utils.dart';
import 'api_service.dart';

String _encodeForAi(Uint8List bytes) =>
    photoBase64Jpeg(bytes, maxDim: 1600, quality: 88);

/// Vision-model fallback for Aadhaar photos.
///
/// On-device ML Kit is fast and works offline, but it is a plain character
/// recogniser: motion blur, glare or a low-resolution frame turn a name into
/// noise and it has no idea which line is the name. The backend already has a
/// vision model (Gemini, with OCR.space + regex as fallback) that reads the
/// card semantically and returns clean fields, so this class decides when the
/// local pass is not trustworthy and asks that model instead.
class AadhaarAiOcr {
  /// Sharpness below this is treated as blurred. Measured as the variance of
  /// the Laplacian on a downscaled grayscale copy: crisp card text produces
  /// strong edges (hundreds+), a soft or motion-blurred frame stays low.
  static const double blurThreshold = 55;

  /// Shorter text than this from ML Kit means it barely saw the card.
  static const int minReadableChars = 40;

  /// Variance-of-Laplacian sharpness score for a JPEG/PNG frame. Runs in an
  /// isolate via `compute`, so it is safe to call on a full camera image.
  static double sharpnessOf(Uint8List bytes) {
    final decoded = img.decodeImage(bytes);
    if (decoded == null) return 0;

    final longest = math.max(decoded.width, decoded.height);
    final frame = longest > 640
        ? img.copyResize(
            decoded,
            width: longest > 0
                ? (decoded.width * 640 / longest).round().clamp(1, 640)
                : decoded.width,
            height: longest > 0
                ? (decoded.height * 640 / longest).round().clamp(1, 640)
                : decoded.height,
            interpolation: img.Interpolation.average,
          )
        : decoded;

    final gray = img.grayscale(frame);
    final w = gray.width;
    final h = gray.height;
    if (w < 3 || h < 3) return 0;

    var sum = 0.0;
    var sumSq = 0.0;
    var n = 0;

    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        final c = gray.getPixel(x, y).r.toDouble();
        final lap = 4 * c -
            gray.getPixel(x - 1, y).r -
            gray.getPixel(x + 1, y).r -
            gray.getPixel(x, y - 1).r -
            gray.getPixel(x, y + 1).r;
        sum += lap;
        sumSq += lap * lap;
        n++;
      }
    }

    if (n == 0) return 0;
    final mean = sum / n;
    return sumSq / n - mean * mean;
  }

  /// Whether the on-device read is too incomplete or too blurry to trust.
  /// Missing core fields alone is enough: a crisp card that yields three of
  /// four fields still deserves one AI pass.
  static bool shouldUseAi({
    required bool localFailed,
    required int foundFields,
    required int expectedFields,
    required int textLength,
    required double sharpness,
  }) {
    if (localFailed) return true;
    if (textLength < minReadableChars) return true;
    if (foundFields < expectedFields) return true;
    return sharpness < blurThreshold;
  }

  /// Sends the photo to the backend vision model. `side` is 'front', 'back' or
  /// 'all'. Returns the fields the model scraped; throws when the backend is
  /// unreachable or could not read the card.
  static Future<Map<String, dynamic>> read(
    Uint8List bytes, {
    required String side,
  }) async {
    // Re-encode flat at 1600px / q88: big enough for small Aadhaar print,
    // small enough to keep the request quick on a rural connection.
    final base64 = await compute(_encodeForAi, bytes);
    if (base64.isEmpty) {
      throw Exception('Could not encode the photo');
    }
    return ApiService.parseAadhaarPhoto(base64, side: side);
  }
}
