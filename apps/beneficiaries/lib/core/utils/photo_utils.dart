import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image/image.dart' as img;

import '../theme/app_colors.dart';
import '../config/api_config.dart';

/// Downscales a camera frame to a small JPEG data URL. Kept small on purpose:
/// the result is stored inline in the beneficiary's `photo` column and is sent
/// back with every list and detail response.
String photoDataUrl(Uint8List bytes) {
  final decoded = img.decodeImage(bytes);
  if (decoded == null) return '';
  const longestSide = 480;
  final longest =
      decoded.width > decoded.height ? decoded.width : decoded.height;
  final scale = longest > longestSide ? longestSide / longest : 1.0;
  final resized = img.copyResize(
    decoded,
    width: (decoded.width * scale).round(),
    height: (decoded.height * scale).round(),
  );
  return 'data:image/jpeg;base64,${base64Encode(img.encodeJpg(resized, quality: 80))}';
}

/// Downscales a camera frame and returns the raw JPEG base64 (no data-URL
/// prefix), ready for the document upload endpoint.
///
/// Higher [quality]/[maxDim] matters for OCR: the vision model needs the small
/// Aadhaar print to survive re-encoding, so card reads pass 1600px / q88.
String photoBase64Jpeg(Uint8List bytes,
    {int maxDim = 900, int quality = 80}) {
  final decoded = img.decodeImage(bytes);
  if (decoded == null) return '';
  final longest =
      decoded.width > decoded.height ? decoded.width : decoded.height;
  final scale = longest > maxDim ? maxDim / longest : 1.0;
  final resized = img.copyResize(
    decoded,
    width: (decoded.width * scale).round(),
    height: (decoded.height * scale).round(),
  );
  return base64Encode(img.encodeJpg(resized, quality: quality));
}

Uint8List dataUrlBytes(String dataUrl) {
  final comma = dataUrl.indexOf(',');
  final b64 = comma == -1 ? dataUrl : dataUrl.substring(comma + 1);
  return base64Decode(b64);
}

/// True when a `photo` value is an inline image we can render directly.
bool isInlinePhoto(String? photo) =>
    photo != null && photo.startsWith('data:image');

/// True when a `photo` value is a remote URL.
bool isRemotePhoto(String? photo) =>
    photo != null && (photo.startsWith('http://') || photo.startsWith('https://'));

/// Resolve a possibly relative media URL against the configured backend base.
/// Local mode stores relative `/api/media/...` paths; turn them into absolute
/// URLs so Flutter's NetworkImage/Image.network can fetch them.
String resolveMediaUrl(String? value) {
  final v = (value ?? '').trim();
  if (v.isEmpty) return '';
  if (v.startsWith('http://') || v.startsWith('https://')) return v;
  final base = Config.apiBaseUrl.replaceFirst(RegExp(r'/api/?$'), '');
  if (v.startsWith('/')) return '$base$v';
  return '$base/$v';
}

/// Small avatar tile used before a photo is attached, and as the fallback when
/// an inline image fails to decode.
class PhotoPlaceholder extends StatelessWidget {
  final double size;

  const PhotoPlaceholder({super.key, this.size = 64});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: AppColors.primaryBlueSoft,
        borderRadius: BorderRadius.circular(size / 4),
      ),
      alignment: Alignment.center,
      child: Icon(Icons.person_outline, size: size * 0.42, color: AppColors.primaryBlue),
    );
  }
}
