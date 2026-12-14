import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:image_picker/image_picker.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'supabase_config.dart';

/// Which set of pictures we are dealing with.
///
/// Both buckets are PRIVATE. The landlord's own avatar lives in the public
/// `avatars` bucket because it is their own face in their own chrome; these
/// two are not that. A tenant photograph is personal data about someone who
/// never chose to use this app, and a property photograph shows where people
/// live — neither belongs behind a URL that works for anybody who has it.
enum ImageKind {
  property('property-images', 1600, false),
  tenant('tenant-photos', 900, false),

  /// The landlord's own face, in their own chrome. Public, because it is the
  /// one picture here that is theirs to show and the web app already treats it
  /// that way — see migration 0009.
  avatar('avatars', 512, true);

  const ImageKind(this.bucket, this.maxEdge, this.isPublic);
  final String bucket;
  final bool isPublic;

  /// Longest edge to keep. A modern phone camera produces 4000px, 4 MB files;
  /// nothing here is displayed larger than a card, and a landlord on a Tanzanian
  /// mobile connection should not spend their bundle uploading pixels that get
  /// thrown away on render.
  final int maxEdge;
}

/// Picking, uploading and reading back the app's photographs.
///
/// Storage paths are always `<landlord uid>/<owner id>.<ext>`, because the
/// bucket policies decide ownership by comparing the first path segment with
/// `auth.uid()`. Putting the uid anywhere else would make every read a join.
class ImageService {
  ImageService._();

  static final _picker = ImagePicker();
  static SupabaseClient get _client => SupabaseConfig.client;

  /// Signed URLs, kept for the life of the app run.
  ///
  /// A private object needs a signed URL to display, and signing is a round
  /// trip. Without this, a list of twelve properties would sign twelve URLs on
  /// every rebuild — which is both slow and, on a metered connection, rude.
  static final Map<String, _Signed> _signed = {};

  /// Ask for a picture, then put it in [kind]'s bucket under [ownerId].
  ///
  /// Returns the storage path to persist, or null if the person backed out.
  /// Throws with a sentence worth showing when the upload itself fails.
  static Future<String?> pickAndUpload({
    required ImageKind kind,
    required String ownerId,
    required ImageSource source,
  }) async {
    final XFile? picked = await _picker.pickImage(
      source: source,
      maxWidth: kind.maxEdge.toDouble(),
      maxHeight: kind.maxEdge.toDouble(),
      imageQuality: 82,
    );
    if (picked == null) return null;

    final uid = _client.auth.currentUser?.id;
    if (uid == null) {
      throw Exception('Sign in again before adding a picture.');
    }

    final ext = _extensionOf(picked.path);
    final path = '$uid/$ownerId.$ext';
    final bytes = await picked.readAsBytes();

    try {
      await _client.storage.from(kind.bucket).uploadBinary(
            path,
            bytes,
            fileOptions: FileOptions(
              contentType: _mimeFor(ext),
              // A replacement picture reuses the path, so the old one is
              // overwritten rather than left behind paying rent in storage.
              upsert: true,
            ),
          );
    } on StorageException catch (e) {
      throw Exception(_friendly(e));
    }

    // The path was just rewritten, so any URL we signed for it points at the
    // previous picture.
    _signed.remove('${kind.bucket}/$path');
    return path;
  }

  /// A URL that will display [path], or null if there is nothing to show.
  static Future<String?> urlFor(ImageKind kind, String? path) async {
    if (path == null || path.isEmpty) return null;

    // Rows written before the buckets were private may hold a full URL rather
    // than a storage path. Those still work; hand them back untouched — this
    // is also how the web app's avatars arrive.
    if (path.startsWith('http://') || path.startsWith('https://')) return path;

    // A public bucket needs no signature, and asking for one would fail.
    if (kind.isPublic) {
      return _client.storage.from(kind.bucket).getPublicUrl(path);
    }

    final key = '${kind.bucket}/$path';
    final cached = _signed[key];
    if (cached != null && cached.expires.isAfter(DateTime.now())) {
      return cached.url;
    }

    try {
      const ttl = Duration(hours: 6);
      final url = await _client.storage
          .from(kind.bucket)
          .createSignedUrl(path, ttl.inSeconds);
      _signed[key] = _Signed(
        url,
        // Expire our copy early so a URL is never handed to an Image widget
        // moments before the server stops honouring it.
        DateTime.now().add(ttl - const Duration(minutes: 10)),
      );
      return url;
    } catch (e) {
      debugPrint('could not sign $key: $e');
      return null;
    }
  }

  static Future<void> remove(ImageKind kind, String? path) async {
    if (path == null || path.isEmpty || path.startsWith('http')) return;
    try {
      await _client.storage.from(kind.bucket).remove([path]);
    } catch (e) {
      // A picture that will not delete is not worth blocking the action that
      // triggered it — the row it belonged to is already gone.
      debugPrint('could not remove $path: $e');
    }
    _signed.remove('${kind.bucket}/$path');
  }

  static String _extensionOf(String path) {
    final dot = path.lastIndexOf('.');
    if (dot == -1) return 'jpg';
    final ext = path.substring(dot + 1).toLowerCase();
    return const {'jpg', 'jpeg', 'png', 'webp'}.contains(ext) ? ext : 'jpg';
  }

  static String _mimeFor(String ext) => switch (ext) {
        'png' => 'image/png',
        'webp' => 'image/webp',
        _ => 'image/jpeg',
      };

  static String _friendly(StatusException e) {
    final m = e.message.toLowerCase();
    if (m.contains('exceeded') || m.contains('too large')) {
      return 'That picture is too large. Try a smaller one.';
    }
    if (m.contains('mime') || m.contains('type')) {
      return 'That file is not a picture. Use a JPG or PNG.';
    }
    return 'Could not upload the picture. Check your connection and try again.';
  }
}

/// Supabase names its storage error type differently across versions; this
/// keeps the friendly-message helper honest without pinning to one of them.
typedef StatusException = StorageException;

class _Signed {
  const _Signed(this.url, this.expires);
  final String url;
  final DateTime expires;
}

/// True when the platform can offer a camera as well as a gallery.
bool get hasCamera => !kIsWeb && (Platform.isAndroid || Platform.isIOS);
