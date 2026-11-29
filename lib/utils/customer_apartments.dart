/// Apartment identity is the address record, never the building or street text.
String selectedApartmentId(Map<String, dynamic> profile) =>
    (profile['addressId'] ?? '').toString().trim();

List<Map<String, dynamic>> forSelectedApartment(
  List<Map<String, dynamic>> items,
  Map<String, dynamic> profile,
) {
  final id = selectedApartmentId(profile);
  if (id.isEmpty) return items; // Demo/legacy profile without address records.
  return items
      .where((item) => (item['addressId'] ?? '').toString() == id)
      .toList();
}

String apartmentLabel(Map<String, dynamic> address) => [
      address['address'],
      if ((address['apartment'] ?? '').toString().isNotEmpty)
        'кв. ${address['apartment']}',
    ].where((value) => value != null && '$value'.trim().isNotEmpty).join(', ');
