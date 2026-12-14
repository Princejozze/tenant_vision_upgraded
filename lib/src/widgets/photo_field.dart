import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:image_picker/image_picker.dart';

import '../services/image_service.dart';
import '../theme/app_theme.dart';

/// A picture field, used by both the property form and the tenant form.
///
/// Shows what is there, offers camera or gallery, and can take it away again.
/// The upload happens as soon as a picture is chosen rather than on save, so
/// the person sees whether it worked while they still have the form open —
/// finding out at save time that the photo failed, after filling in eight
/// other fields, is the version of this that makes people give up.
class PhotoField extends StatefulWidget {
  const PhotoField({
    super.key,
    required this.kind,
    required this.ownerId,
    required this.path,
    required this.onChanged,
    this.label = 'Photo',
    this.hint,
    this.circular = false,
  });

  final ImageKind kind;

  /// The id the file is filed under — the house id or the tenant id.
  final String ownerId;

  /// Storage path of the current picture, if there is one.
  final String? path;

  /// Called with the new storage path, or null when it is taken away.
  final ValueChanged<String?> onChanged;

  final String label;
  final String? hint;

  /// A tenant is a person, so their photo is a circle; a property is a place,
  /// so its photo is a rectangle. Same widget, different shape.
  final bool circular;

  @override
  State<PhotoField> createState() => _PhotoFieldState();
}

class _PhotoFieldState extends State<PhotoField> {
  bool _busy = false;
  String? _error;

  Future<void> _choose(ImageSource source) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final path = await ImageService.pickAndUpload(
        kind: widget.kind,
        ownerId: widget.ownerId,
        source: source,
      );
      if (path != null) widget.onChanged(path);
    } catch (e) {
      if (mounted) {
        setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _sheet() {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (hasCamera)
              ListTile(
                leading: const Icon(Icons.photo_camera_outlined),
                title: Text(tr('Take a photo')),
                onTap: () {
                  Navigator.pop(ctx);
                  _choose(ImageSource.camera);
                },
              ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: Text(tr('Choose from gallery')),
              onTap: () {
                Navigator.pop(ctx);
                _choose(ImageSource.gallery);
              },
            ),
            if (widget.path != null)
              ListTile(
                leading: const Icon(Icons.delete_outline, color: AppColors.danger),
                title: Text(tr('Remove photo'),
                    style: TextStyle(color: AppColors.danger)),
                onTap: () {
                  Navigator.pop(ctx);
                  ImageService.remove(widget.kind, widget.path);
                  widget.onChanged(null);
                },
              ),
            const SizedBox(height: AppSpace.s2),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final size = widget.circular ? 88.0 : 104.0;
    final radius = widget.circular
        ? BorderRadius.circular(size)
        : BorderRadius.circular(AppRadius.md);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(widget.label,
            style: GoogleFonts.inter(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: AppColors.text2)),
        const SizedBox(height: AppSpace.s2),
        Row(
          children: [
            InkWell(
              onTap: _busy ? null : _sheet,
              borderRadius: radius,
              child: Container(
                width: widget.circular ? size : size * 1.35,
                height: size,
                decoration: BoxDecoration(
                  color: AppColors.surface2,
                  borderRadius: radius,
                  border: Border.all(
                    color: _error != null ? AppColors.danger : AppColors.border,
                  ),
                ),
                clipBehavior: Clip.antiAlias,
                child: _busy
                    ? const Center(
                        child: SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                      )
                    : _Preview(kind: widget.kind, path: widget.path),
              ),
            ),
            const SizedBox(width: AppSpace.s4),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  OutlinedButton.icon(
                    onPressed: _busy ? null : _sheet,
                    icon: Icon(
                      widget.path == null
                          ? Icons.add_a_photo_outlined
                          : Icons.edit_outlined,
                      size: 17,
                    ),
                    label: Text(widget.path == null ? 'Add photo' : 'Change'),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 6),
                    Text(_error!,
                        style: GoogleFonts.inter(
                            fontSize: 11.5, color: AppColors.danger)),
                  ] else if (widget.hint != null) ...[
                    const SizedBox(height: 6),
                    Text(widget.hint!,
                        style: GoogleFonts.inter(
                            fontSize: 11.5, color: AppColors.text3)),
                  ],
                ],
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _Preview extends StatelessWidget {
  const _Preview({required this.kind, required this.path});
  final ImageKind kind;
  final String? path;

  @override
  Widget build(BuildContext context) {
    if (path == null) {
      return Icon(
        kind == ImageKind.tenant
            ? Icons.person_outline_rounded
            : Icons.apartment_rounded,
        color: AppColors.text3,
        size: 26,
      );
    }
    return FutureBuilder<String?>(
      future: ImageService.urlFor(kind, path),
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) {
          return const Center(
            child: SizedBox(
                width: 18, height: 18,
                child: CircularProgressIndicator(strokeWidth: 2)),
          );
        }
        final url = snap.data;
        if (url == null) {
          return const Icon(Icons.broken_image_outlined,
              color: AppColors.text3, size: 24);
        }
        return Image.network(
          url,
          fit: BoxFit.cover,
          errorBuilder: (_, __, ___) => const Icon(
              Icons.broken_image_outlined, color: AppColors.text3, size: 24),
        );
      },
    );
  }
}

/// A small round photo for lists — a tenant's face beside their name.
class PhotoAvatar extends StatelessWidget {
  const PhotoAvatar({
    super.key,
    required this.kind,
    required this.path,
    required this.fallback,
    this.size = 40,
  });

  final ImageKind kind;
  final String? path;

  /// Shown when there is no picture: initials read better than a grey silhouette.
  final String fallback;
  final double size;

  @override
  Widget build(BuildContext context) {
    final initials = Container(
      width: size,
      height: size,
      decoration: const BoxDecoration(
          color: AppColors.green100, shape: BoxShape.circle),
      alignment: Alignment.center,
      child: Text(
        fallback,
        style: GoogleFonts.inter(
          fontSize: size * 0.38,
          fontWeight: FontWeight.w700,
          color: AppColors.green700,
        ),
      ),
    );

    if (path == null || path!.isEmpty) return initials;

    return FutureBuilder<String?>(
      future: ImageService.urlFor(kind, path),
      builder: (context, snap) {
        final url = snap.data;
        if (url == null) return initials;
        return ClipOval(
          child: Image.network(
            url,
            width: size,
            height: size,
            fit: BoxFit.cover,
            errorBuilder: (_, __, ___) => initials,
            // Keep the initials up until the face is decoded. Without this the
            // avatar is an empty hole for the length of the download, and a
            // tenant row with a photo looked worse than one without.
            frameBuilder: (context, child, frame, wasSynchronouslyLoaded) {
              if (wasSynchronouslyLoaded) return child;
              return Stack(
                alignment: Alignment.center,
                children: [
                  if (frame == null) initials,
                  AnimatedOpacity(
                    opacity: frame == null ? 0 : 1,
                    duration: const Duration(milliseconds: 220),
                    curve: Curves.easeOut,
                    child: child,
                  ),
                ],
              );
            },
          ),
        );
      },
    );
  }
}
