import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'edit_property_screen.dart';
import '../widgets/entity_cards.dart';
import '../widgets/search_field.dart';
import '../widgets/photo_field.dart';
import '../services/image_service.dart';
import 'package:uuid/uuid.dart';

import '../theme/app_theme.dart';
import 'package:provider/provider.dart';
import '../services/supabase_house_service.dart';
import '../models/house.dart';
import '../utils/app_errors.dart';
import '../widgets/upgrade_prompt.dart';
import 'house_rooms_screen.dart';

/// How the portfolio is listed.
///
/// Remembered for the session only. Which one a landlord wants depends on what
/// they are doing — browsing, or hunting for one building — and that changes
/// several times a day, so persisting it would be guessing at the wrong moment.
enum _PropertyView { cards, rows }

class PropertiesScreen extends StatefulWidget {
  const PropertiesScreen({super.key});

  @override
  State<PropertiesScreen> createState() => _PropertiesScreenState();
}

class _PropertiesScreenState extends State<PropertiesScreen> {
  final _search = TextEditingController();
  String _query = '';
  _PropertyView _view = _PropertyView.cards;

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  /// Name, area and street are all searched, because a landlord thinks of a
  /// building by whichever of the three they wrote down that day.
  List<House> _filter(List<House> houses) {
    final q = _query.trim().toLowerCase();
    if (q.isEmpty) return houses;
    return houses.where((h) {
      return h.name.toLowerCase().contains(q) ||
          h.location.toLowerCase().contains(q) ||
          h.address.toLowerCase().contains(q);
    }).toList();
  }

  /// Creates a property together with the rentable spaces it holds.
  ///
  /// The old form created an empty shell and left the landlord to add every
  /// room by hand afterwards — eighteen trips through a dialog for a three-floor
  /// block of six. This one asks what the building is and how many spaces are
  /// let, and the database provisions that many vacant rooms in one call.
  ///
  /// Any rentable space is a room: an apartment upstairs, a room in a
  /// ground-level house, or a whole house let to one family.
  /// See architecture/sop_house_room_management.md, section 3.
  void _showAddHouseDialog(BuildContext context) {
    // The screen's context. Inside the dialog `context` is the dialog's own,
    // which is gone once the property comes back — so the result, and above
    // all a refusal, would never be shown.
    final screenContext = context;
    final nameController = TextEditingController();
    final locationController = TextEditingController();
    final addressController = TextEditingController();
    final descriptionController = TextEditingController();

    bool hasUtilities = false;
    PropertyType propertyType = PropertyType.single;

    String? imagePath;
    final photoId = const Uuid().v4();

    // One entry per floor, holding that floor's rentable-space count. A storey
    // block does not have to be uniform — four units on the ground floor under
    // six above is ordinary — so each floor is counted separately.
    List<int> unitsPerFloor = <int>[4, 4, 4];
    int roomCount = 4;

    showDialog(
      context: context,
      builder: (dialogCtx) => StatefulBuilder(
        builder: (context, setState) {
          final theme = Theme.of(context);

          int plannedTotal() {
            switch (propertyType) {
              case PropertyType.wholeHouse:
                return 1;
              case PropertyType.single:
                return roomCount;
              case PropertyType.storey:
                return unitsPerFloor.fold(0, (sum, n) => sum + n);
            }
          }

          /// A small "- n +" control. Steppers rather than text fields because
          /// these are always small whole numbers, and a stepper cannot be left
          /// holding a half-typed or non-numeric value.
          Widget stepper({
            required String label,
            required int value,
            required int min,
            required int max,
            required ValueChanged<int> onChanged,
          }) {
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(
                children: [
                  Expanded(child: Text(label, style: theme.textTheme.bodyMedium)),
                  IconButton(
                    icon: const Icon(Icons.remove_circle_outline_rounded),
                    tooltip: tr('Fewer'),
                    onPressed: value > min ? () => onChanged(value - 1) : null,
                  ),
                  SizedBox(
                    width: 36,
                    child: Text(
                      '$value',
                      textAlign: TextAlign.center,
                      style: theme.textTheme.titleMedium,
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.add_circle_outline_rounded),
                    tooltip: tr('More'),
                    onPressed: value < max ? () => onChanged(value + 1) : null,
                  ),
                ],
              ),
            );
          }

          final total = plannedTotal();

          return AlertDialog(
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
            title: Row(
              children: [
                Icon(Icons.add_home_work_rounded, color: AppColors.green700),
                SizedBox(width: 8),
                Expanded(child: Text(tr('Add New Property'))),
              ],
            ),
            content: SingleChildScrollView(
              child: SizedBox(
                width: 480,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    TextField(
                      controller: nameController,
                      decoration: InputDecoration(
                        labelText: tr('Property Name *'),
                        hintText: tr('e.g. Sunrise Apartments'),
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 16),
                    TextField(
                      controller: locationController,
                      decoration: InputDecoration(
                        labelText: tr('City / Region *'),
                        hintText: tr('e.g. Dar es Salaam'),
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 16),
                    TextField(
                      controller: addressController,
                      decoration: InputDecoration(
                        labelText: tr('Street Address *'),
                        hintText: tr('e.g. Plot 12, Kinondoni Road'),
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 16),
                    DropdownButtonFormField<PropertyType>(
                      initialValue: propertyType,
                      decoration: InputDecoration(
                        labelText: tr('What kind of property is this? *'),
                        border: OutlineInputBorder(),
                      ),
                      items: [
                        DropdownMenuItem(
                          value: PropertyType.storey,
                          child: Text(tr('Storey building — units on several floors')),
                        ),
                        DropdownMenuItem(
                          value: PropertyType.single,
                          child: Text(tr('Single house — several rentable rooms')),
                        ),
                        DropdownMenuItem(
                          value: PropertyType.wholeHouse,
                          child: Text(tr('Whole house — let as one unit')),
                        ),
                      ],
                      onChanged: (val) {
                        if (val != null) setState(() => propertyType = val);
                      },
                    ),

                    // --- capacity, which depends entirely on the type above ---
                    if (propertyType == PropertyType.storey) ...[
                      const SizedBox(height: 8),
                      stepper(
                        label: tr('How many floors? (ground floor is floor 1)'),
                        value: unitsPerFloor.length,
                        min: 1,
                        max: 50,
                        onChanged: (n) => setState(() {
                          if (n > unitsPerFloor.length) {
                            // New floors copy the floor below, which is right far
                            // more often than starting them at one.
                            unitsPerFloor.add(unitsPerFloor.last);
                          } else {
                            unitsPerFloor.removeLast();
                          }
                        }),
                      ),
                      const Divider(height: 20),
                      Text(
                        tr('Rentable units on each floor'),
                        style: theme.textTheme.labelLarge,
                      ),
                      for (var f = 0; f < unitsPerFloor.length; f++)
                        stepper(
                          label: trp('Floor {0}', [f + 1]),
                          value: unitsPerFloor[f],
                          min: 1,
                          max: 200,
                          onChanged: (n) => setState(() => unitsPerFloor[f] = n),
                        ),
                    ] else if (propertyType == PropertyType.single) ...[
                      const SizedBox(height: 8),
                      stepper(
                        label: tr('How many rentable rooms?'),
                        value: roomCount,
                        min: 1,
                        max: 500,
                        onChanged: (n) => setState(() => roomCount = n),
                      ),
                    ],

                    // No rent or deposit here on purpose. Rooms in the same
                    // building are not worth the same — a self-contained unit on
                    // the ground floor and a single room upstairs are different
                    // products — so one price for the whole property would be
                    // wrong for most of the rooms it stamped. Price is agreed per
                    // room: when a tenant is assigned to it, or by editing the
                    // room. See architecture/sop_house_room_management.md §3.3.
                    const SizedBox(height: 16),
                    PhotoField(
                      kind: ImageKind.property,
                      ownerId: photoId,
                      path: imagePath,
                      label: tr('Photo of the property'),
                      hint: tr('Optional. Helps you tell houses apart at a glance.'),
                      onChanged: (path) => setState(() => imagePath = path),
                    ),
                    const SizedBox(height: 16),
                    TextField(
                      controller: descriptionController,
                      maxLines: 2,
                      decoration: InputDecoration(
                        labelText: tr('Description (Optional)'),
                        hintText: tr('e.g. Multi-unit residential complex'),
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 12),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(tr('Includes Utilities')),
                      subtitle: Text(tr('Track water/electricity with rooms')),
                      value: hasUtilities,
                      onChanged: (val) => setState(() => hasUtilities = val),
                    ),
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: theme.colorScheme.surfaceContainerHighest,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(
                        propertyType == PropertyType.wholeHouse
                            ? 'The whole house will be set up as a single rentable '
                                'space. You set its rent when you add the tenant.'
                            : 'This creates $total vacant '
                                '${total == 1 ? 'room' : 'rooms'}'
                                '${propertyType == PropertyType.storey ? ', numbered 101, 102, 201…' : ', numbered Room 1 to Room $total'}'
                                '. Each one starts unpriced — set its rent when you '
                                'add a tenant, or price the rooms individually.',
                        style: theme.textTheme.bodySmall,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogCtx),
                child: Text(tr('Cancel')),
              ),
              ElevatedButton(
                onPressed: () async {
                  final name = nameController.text.trim();
                  final loc = locationController.text.trim();
                  final addr = addressController.text.trim();
                  if (name.isEmpty || loc.isEmpty || addr.isEmpty) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text(tr('Please fill in all required fields.'))),
                    );
                    return;
                  }

                  final units = switch (propertyType) {
                    PropertyType.wholeHouse => <int>[1],
                    PropertyType.single => <int>[roomCount],
                    PropertyType.storey => List<int>.from(unitsPerFloor),
                  };

                  Navigator.pop(dialogCtx);
                  final houseService = context.read<SupabaseHouseService>();
                  final created = await houseService.addHouse(
                    name: name,
                    location: loc,
                    address: addr,
                    propertyType: propertyType,
                    unitsPerFloor: units,
                    description: descriptionController.text.trim().isEmpty
                        ? null
                        : descriptionController.text.trim(),
                    hasUtilities: hasUtilities,
                    imagePath: imagePath,
                  );

                  if (!screenContext.mounted) return;
                  if (created == null) {
                    // PLAN_LIMIT comes with "Contact us to upgrade"; anything
                    // else as its sentence. This failure used to be silent.
                    showAppError(
                      screenContext,
                      houseService.lastError ??
                          AppError(message: tr('Could not create the property.')),
                    );
                    return;
                  }
                  final made = units.fold(0, (sum, n) => sum + n);
                  ScaffoldMessenger.of(screenContext).showSnackBar(
                    SnackBar(
                      content: Text(
                        'House "${created.name}" created with $made vacant '
                        '${made == 1 ? 'room' : 'rooms'}.',
                      ),
                    ),
                  );
                },
                child: Text(tr('Create Property')),
              ),
            ],
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final houseService = context.watch<SupabaseHouseService>();
    final houses = houseService.houses;
    final shown = _filter(houses);

    return Scaffold(
      body: houseService.isLoading
          ? const Center(child: CircularProgressIndicator())
          // A load that FAILED and a portfolio that is genuinely empty are not
          // the same thing, and showing "No properties added yet" for both
          // tells a landlord with twenty houses that they have none. The
          // service already captured the reason; it was just never shown.
          : (houses.isEmpty && houseService.errorMessage != null)
              ? _LoadFailed(
                  message: houseService.errorMessage!,
                  onRetry: () => houseService.fetchHouses(),
                )
              : houses.isEmpty
                  ? _empty(context)
                  : Column(
                      children: [
                        Padding(
                          padding: const EdgeInsets.fromLTRB(20, 16, 20, 10),
                          child: SearchField(
                            controller: _search,
                            hint: tr('Search by name, area or street'),
                            onChanged: (v) => setState(() => _query = v),
                            trailing: _ViewToggle(
                              view: _view,
                              onChanged: (v) => setState(() => _view = v),
                            ),
                          ),
                        ),
                        Expanded(
                          child: shown.isEmpty
                              ? NoSearchResults(
                                  message: trp(
                                      'No property matches “{0}”.', [_query]),
                                  clearLabel: tr('Clear search'),
                                  onClear: () {
                                    _search.clear();
                                    setState(() => _query = '');
                                  },
                                )
                              : _list(context, shown),
                        ),
                      ],
                    ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _showAddHouseDialog(context),
        icon: const Icon(Icons.add_home_work_rounded),
        label: Text(tr('Add Property')),
      ),
    );
  }

  Widget _list(BuildContext context, List<House> shown) {
    final cards = _view == _PropertyView.cards;

    return ListView.separated(
      // Room at the bottom for the floating button, which otherwise sits on
      // top of the last card and hides its menu.
      padding: const EdgeInsets.fromLTRB(20, 4, 20, 96),
      itemCount: shown.length,
      separatorBuilder: (_, __) => SizedBox(height: cards ? 16 : 10),
      itemBuilder: (context, index) {
        final house = shown[index];
        void open() => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => HouseRoomsScreen(houseId: house.id),
              ),
            );

        return cards
            ? PropertyCard(
                house: house,
                onTap: open,
                onMenu: () => _propertyMenu(context, house),
              )
            : PropertyRow(
                house: house,
                onTap: open,
                onMenu: () => _propertyMenu(context, house),
              );
      },
    );
  }

  Widget _empty(BuildContext context) {
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(Icons.home_work_outlined,
              size: 64, color: AppColors.borderStrong),
          const SizedBox(height: 16),
          Text(
            tr('No Properties Added Yet'),
            style: Theme.of(context)
                .textTheme
                .titleLarge
                ?.copyWith(color: AppColors.text2),
          ),
          const SizedBox(height: 8),
          Text(
            tr('Create your first property to start managing rooms and leases.'),
            style: TextStyle(color: AppColors.text3),
          ),
          const SizedBox(height: 20),
          ElevatedButton.icon(
            onPressed: () => _showAddHouseDialog(context),
            icon: const Icon(Icons.add_rounded),
            label: Text(tr('Add Property')),
          ),
        ],
      ),
    );
  }

  /// What the card's ⋮ opens.
  ///
  /// Editing and removing a property belong together and belong on the
  /// property itself — adding a room from a global button meant choosing a
  /// property from a dropdown first, which is a question the app already
  /// knew the answer to.
  void _propertyMenu(BuildContext context, House house) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(
            leading: const Icon(Icons.edit_outlined),
            title: Text(tr('Modify property')),
            subtitle: Text(tr('Name, location, photo and its rooms')),
            onTap: () {
              Navigator.pop(ctx);
              Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => EditPropertyScreen(houseId: house.id),
                ),
              );
            },
          ),
          ListTile(
            leading: const Icon(Icons.archive_outlined, color: AppColors.danger),
            title: Text(tr('Remove property'),
                style: TextStyle(color: AppColors.danger)),
            subtitle: Text(tr('Comes off your list; history is kept')),
            onTap: () {
              Navigator.pop(ctx);
              _confirmArchive(context, house);
            },
          ),
          const SizedBox(height: 8),
        ]),
      ),
    );
  }

  /// Removing a property archives it; it is never destroyed.
  ///
  /// A property is the parent of its rooms, its tenancies and every receipt
  /// ever issued in it. A real delete would take a landlord's financial
  /// history with it, so the button says what it actually does and the
  /// dialog says where the records go.
  Future<void> _confirmArchive(BuildContext context, House house) async {
    final service = context.read<SupabaseHouseService>();
    final messenger = ScaffoldMessenger.of(context);

    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(trp('Remove {0}?', [house.name])),
        content: Text(
          tr('It comes off your list, and its rooms, tenants and receipts are '
          'kept. You can bring it back from Archived properties.'),
          style: TextStyle(fontSize: 13.5, height: 1.5),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(tr('Keep it'))),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: TextButton.styleFrom(foregroundColor: AppColors.danger),
            child: Text(tr('Remove')),
          ),
        ],
      ),
    );
    if (go != true) return;

    final ok = await service.archiveHouse(house.id);
    messenger.showSnackBar(SnackBar(
      content: Text(ok
          ? '${house.name} removed. Its history is kept.'
          : service.errorMessage ?? 'Could not remove that property.'),
      backgroundColor: ok ? null : AppColors.danger,
    ));
  }
}

/// Cards or rows, as two segments.
class _ViewToggle extends StatelessWidget {
  const _ViewToggle({required this.view, required this.onChanged});

  final _PropertyView view;
  final ValueChanged<_PropertyView> onChanged;

  @override
  Widget build(BuildContext context) {
    Widget seg(_PropertyView v, IconData icon, String tip) {
      final on = view == v;
      return Tooltip(
        message: tip,
        child: InkWell(
          onTap: on ? null : () => onChanged(v),
          borderRadius: BorderRadius.circular(AppRadius.sm),
          child: Container(
            width: 38,
            height: 40,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: on ? AppColors.green100 : Colors.transparent,
              borderRadius: BorderRadius.circular(AppRadius.sm),
            ),
            child: Icon(icon,
                size: 19,
                color: on ? AppColors.green700 : AppColors.text3),
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        color: AppColors.surface2,
        border: Border.all(color: AppColors.border),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        seg(_PropertyView.cards, Icons.grid_view_rounded, tr('Cards')),
        seg(_PropertyView.rows, Icons.view_list_rounded, tr('List')),
      ]),
    );
  }
}


/// Shown when the properties could not be loaded.
///
/// The service catches every failure into `errorMessage` and the screen used
/// to ignore it, so an expired session, a dropped connection and a genuinely
/// empty portfolio all rendered as "No Properties Added Yet". That is the
/// worst kind of empty state: it answers a question the app does not actually
/// know the answer to.
class _LoadFailed extends StatelessWidget {
  const _LoadFailed({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpace.s8),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(Icons.cloud_off_rounded, size: 46, color: AppColors.text3),
            const SizedBox(height: AppSpace.s4),
            Text(
              tr('Could not load your properties'),
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 6),
            Text(
              message,
              textAlign: TextAlign.center,
              style: const TextStyle(
                  fontSize: 13, height: 1.5, color: AppColors.text3),
            ),
            const SizedBox(height: AppSpace.s5),
            OutlinedButton.icon(
              onPressed: onRetry,
              icon: const Icon(Icons.refresh_rounded, size: 18),
              label: Text(tr('Try again')),
            ),
          ],
        ),
      ),
    );
  }
}
