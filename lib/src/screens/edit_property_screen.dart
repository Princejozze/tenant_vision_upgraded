import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';

import '../models/house.dart';
import '../models/room.dart';
import '../services/image_service.dart';
import '../services/supabase_house_service.dart';
import '../theme/app_theme.dart';
import '../utils/app_errors.dart';
import '../utils/money.dart';
import '../widgets/photo_field.dart';
import '../widgets/upgrade_prompt.dart';

/// Editing a property, and its rooms, in one place.
///
/// Adding a room used to be a global action: a button somewhere else, then a
/// dropdown asking which property — a question the app already knew the answer
/// to the moment you opened a property. Rooms belong to a building, so they are
/// managed from the building.
///
/// Renaming is here for the same reason. A landlord numbers rooms the way the
/// building is actually numbered — A1, G3, "Back room" — and the provisioning
/// step that created them guessed. Guessing is fine as a starting point and
/// unhelpful as a permanent state.
class EditPropertyScreen extends StatefulWidget {
  const EditPropertyScreen({super.key, required this.houseId});

  final String houseId;

  @override
  State<EditPropertyScreen> createState() => _EditPropertyScreenState();
}

class _EditPropertyScreenState extends State<EditPropertyScreen> {
  late final TextEditingController _name;
  late final TextEditingController _location;
  late final TextEditingController _address;

  String? _imagePath;
  bool _loaded = false;
  bool _saving = false;

  House? get _house {
    for (final h in context.read<SupabaseHouseService>().houses) {
      if (h.id == widget.houseId) return h;
    }
    return null;
  }

  @override
  void initState() {
    super.initState();
    _name = TextEditingController();
    _location = TextEditingController();
    _address = TextEditingController();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final h = _house;
      if (h == null) return;
      _name.text = h.name;
      _location.text = h.location;
      _address.text = h.address;
      setState(() {
        _imagePath = h.imageUrl;
        _loaded = true;
      });
    });
  }

  @override
  void dispose() {
    _name.dispose();
    _location.dispose();
    _address.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final h = _house;
    if (h == null) return;
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);

    if (_name.text.trim().isEmpty) {
      messenger.showSnackBar(SnackBar(
        content: Text(tr('A property needs a name.')),
        backgroundColor: AppColors.danger,
      ));
      return;
    }

    setState(() => _saving = true);
    final ok = await context.read<SupabaseHouseService>().updateHouse(
          h.copyWith(
            name: _name.text.trim(),
            location: _location.text.trim(),
            address: _address.text.trim(),
            imageUrl: _imagePath,
          ),
        );
    if (!mounted) return;
    setState(() => _saving = false);

    if (ok) {
      navigator.pop();
      messenger.showSnackBar(SnackBar(content: Text(tr('Property updated.'))));
    } else {
      messenger.showSnackBar(SnackBar(
        content: Text(context.read<SupabaseHouseService>().errorMessage ??
            'Could not save those changes.'),
        backgroundColor: AppColors.danger,
      ));
    }
  }

  @override
  Widget build(BuildContext context) {
    final service = context.watch<SupabaseHouseService>();
    House? house;
    for (final h in service.houses) {
      if (h.id == widget.houseId) house = h;
    }

    if (house == null) {
      return Scaffold(
        appBar: AppBar(title: Text(tr('Property'))),
        body: Center(child: Text(tr('That property is no longer here.'))),
      );
    }

    final rooms = [...house.rooms]
      ..sort((a, b) => a.roomNumber.compareTo(b.roomNumber));

    return Scaffold(
      appBar: AppBar(
        title: Text(tr('Modify property')),
        actions: [
          TextButton(
            onPressed: _saving ? null : _save,
            child: _saving
                ? const SizedBox(
                    width: 16, height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2))
                : Text(tr('Save')),
          ),
        ],
      ),
      body: !_loaded
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(AppSpace.s4),
              children: [
                PhotoField(
                  kind: ImageKind.property,
                  ownerId: house.id,
                  path: _imagePath,
                  label: tr('Photo of the property'),
                  hint: tr('Shown on the property card.'),
                  onChanged: (p) => setState(() => _imagePath = p),
                ),
                const SizedBox(height: AppSpace.s5),
                TextField(
                  controller: _name,
                  decoration: InputDecoration(
                      labelText: tr('Property name'), border: OutlineInputBorder()),
                ),
                const SizedBox(height: AppSpace.s4),
                TextField(
                  controller: _location,
                  decoration: InputDecoration(
                      labelText: tr('Location'), border: OutlineInputBorder()),
                ),
                const SizedBox(height: AppSpace.s4),
                TextField(
                  controller: _address,
                  decoration: InputDecoration(
                      labelText: tr('Address'), border: OutlineInputBorder()),
                ),
                const SizedBox(height: AppSpace.s8),
                Row(
                  children: [
                    Text(tr('Rooms'),
                        style: GoogleFonts.inter(
                            fontSize: 15.5,
                            fontWeight: FontWeight.w700,
                            color: AppColors.text)),
                    const SizedBox(width: 8),
                    Text('${rooms.length}',
                        style: GoogleFonts.inter(
                            fontSize: 13, color: AppColors.text3)),
                    const Spacer(),
                    TextButton.icon(
                      onPressed: () => _addRoom(house!),
                      icon: const Icon(Icons.add_rounded, size: 18),
                      label: Text(tr('Add room')),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpace.s2),
                if (rooms.isEmpty)
                  Container(
                    padding: const EdgeInsets.all(AppSpace.s5),
                    decoration: BoxDecoration(
                      border: Border.all(color: AppColors.border),
                      borderRadius: BorderRadius.circular(AppRadius.md),
                    ),
                    child: Text(
                      tr('No rooms yet. Add the first one to start letting.'),
                      style: GoogleFonts.inter(
                          fontSize: 13, color: AppColors.text3),
                    ),
                  )
                else
                  for (final room in rooms) ...[
                    _RoomRow(
                      room: room,
                      onRename: () => _renameRoom(room),
                      onDelete: room.isOccupied ? null : () => _deleteRoom(room),
                    ),
                    const SizedBox(height: AppSpace.s2),
                  ],
                const SizedBox(height: AppSpace.s8),
              ],
            ),
    );
  }

  Future<void> _addRoom(House house) async {
    final number = TextEditingController();
    final rent = TextEditingController();

    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Add a room')),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: number,
              autofocus: true,
              decoration: InputDecoration(
                labelText: tr('Room number'),
                hintText: tr('A1, G3, Back room…'),
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: AppSpace.s3),
            TextField(
              controller: rent,
              keyboardType: TextInputType.number,
              decoration: InputDecoration(
                labelText: tr('Rent per month (TZS)'),
                helperText: tr('Can be agreed later, when a tenant moves in.'),
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(tr('Cancel'))),
          ElevatedButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(tr('Add'))),
        ],
      ),
    );
    if (go != true || !mounted) return;
    if (number.text.trim().isEmpty) return;

    final messenger = ScaffoldMessenger.of(context);
    final service = context.read<SupabaseHouseService>();
    final added = await service.addRoom(
          houseId: house.id,
          roomNumber: number.text.trim(),
          rentAmount: parseAmount(rent.text) ?? 0,
        );
    if (!mounted) return;
    if (added == null) {
      // A full plan answers PLAN_LIMIT, which comes with "Contact us to
      // upgrade" rather than a bare "could not".
      showAppError(
        context,
        service.lastError ?? AppError(message: tr('Could not add that room.')),
      );
      return;
    }
    messenger.showSnackBar(SnackBar(
      content: Text('Room ${number.text.trim()} added.'),
    ));
  }

  Future<void> _renameRoom(Room room) async {
    final number = TextEditingController(text: room.roomNumber);
    final rent = TextEditingController(text: room.rentAmount.toInt().toString());

    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(trp('Room {0}', [room.roomNumber])),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: number,
              autofocus: true,
              decoration: InputDecoration(
                  labelText: tr('Room number'), border: OutlineInputBorder()),
            ),
            const SizedBox(height: AppSpace.s3),
            TextField(
              controller: rent,
              keyboardType: TextInputType.number,
              decoration: InputDecoration(
                labelText: tr('Rent per month (TZS)'),
                helperText: tr('Changing this does not alter a sitting tenancy.'),
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(tr('Cancel'))),
          ElevatedButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(tr('Save'))),
        ],
      ),
    );
    if (go != true || !mounted) return;

    final messenger = ScaffoldMessenger.of(context);
    final service = context.read<SupabaseHouseService>();
    final ok = await service.updateRoom(
          room.copyWith(
            roomNumber: number.text.trim(),
            rentAmount: parseAmount(rent.text) ?? room.rentAmount,
          ),
        );
    if (!mounted) return;
    messenger.showSnackBar(SnackBar(
      content: Text(ok
          ? 'Room updated.'
          : service.errorMessage ?? 'Could not save that room.'),
      backgroundColor: ok ? null : AppColors.danger,
    ));
  }

  Future<void> _deleteRoom(Room room) async {
    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(trp('Delete room {0}?', [room.roomNumber])),
        content: Text(
          tr('The room is removed from this property. Only a vacant room can be '
          'deleted, so nobody is displaced by this.'),
          style: TextStyle(fontSize: 13.5, height: 1.5),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(tr('Keep it'))),
          TextButton(
            style: TextButton.styleFrom(foregroundColor: AppColors.danger),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(tr('Delete')),
          ),
        ],
      ),
    );
    if (go != true || !mounted) return;

    final messenger = ScaffoldMessenger.of(context);
    final service = context.read<SupabaseHouseService>();
    final ok = await service.deleteRoom(room.id, room.houseId);
    if (!mounted) return;
    messenger.showSnackBar(SnackBar(
      content: Text(ok
          ? 'Room deleted.'
          : service.errorMessage ?? 'Could not delete that room.'),
      backgroundColor: ok ? null : AppColors.danger,
    ));
  }
}

class _RoomRow extends StatelessWidget {
  const _RoomRow({
    required this.room,
    required this.onRename,
    required this.onDelete,
  });

  final Room room;
  final VoidCallback onRename;

  /// Null when the room is occupied — deleting it would displace a tenancy,
  /// so the option is absent rather than present and then refused.
  final VoidCallback? onDelete;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(
          horizontal: AppSpace.s3, vertical: AppSpace.s2),
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.border),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(trp('Unit {0}', [room.roomNumber]),
                    style: GoogleFonts.inter(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: AppColors.text)),
                const SizedBox(height: 1),
                Text(
                  room.rentAmount > 0
                      ? 'TZS ${room.rentAmount.toInt()} per month'
                      : 'Rent not set',
                  style: GoogleFonts.inter(
                      fontSize: 11.5, color: AppColors.text3),
                ),
              ],
            ),
          ),
          StatusPill(
            label: room.isOccupied ? 'Let' : 'Vacant',
            tone: room.isOccupied ? StatusTone.ok : StatusTone.neutral,
          ),
          IconButton(
            onPressed: onRename,
            icon: const Icon(Icons.edit_outlined, size: 18),
            color: AppColors.text3,
            tooltip: tr('Rename or reprice'),
          ),
          if (onDelete != null)
            IconButton(
              onPressed: onDelete,
              icon: const Icon(Icons.delete_outline, size: 18),
              color: AppColors.danger,
              tooltip: tr('Delete room'),
            ),
        ],
      ),
    );
  }
}
