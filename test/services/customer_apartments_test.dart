import 'package:flutter_test/flutter_test.dart';
import 'package:domly/utils/customer_apartments.dart';

void main() {
  test('two apartments in the same building never share packages or orders',
      () {
    final items = <Map<String, dynamic>>[
      {'id': 'package-a', 'addressId': 'a', 'remainingCleanings': 2},
      {'id': 'package-b', 'addressId': 'b', 'remainingCleanings': 6},
      {'id': 'legacy-unbound'},
    ];
    expect(forSelectedApartment(items, {'addressId': 'a'}).single['id'],
        'package-a');
    expect(
        forSelectedApartment(items, {'addressId': 'b'})
            .single['remainingCleanings'],
        6);
    expect(forSelectedApartment(items, {'addressId': 'new'}), isEmpty);
    expect(items.length, 3);
  });
  test('labels distinguish apartments in one house and support legacy demos',
      () {
    expect(apartmentLabel({'address': 'Тестовая, 43', 'apartment': '103'}),
        'Тестовая, 43, кв. 103');
    expect(apartmentLabel({'address': 'Тестовая, 43', 'apartment': '104'}),
        'Тестовая, 43, кв. 104');
    expect(
        forSelectedApartment([
          {'id': 'demo'}
        ], {}).single['id'],
        'demo');
  });
}
