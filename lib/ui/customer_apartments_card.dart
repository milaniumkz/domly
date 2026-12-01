import 'package:flutter/material.dart';
import '../utils/customer_apartments.dart';
import 'domly_ui.dart';

class CustomerApartmentsCard extends StatelessWidget {
  const CustomerApartmentsCard(
      {super.key,
      required this.addresses,
      required this.selectedId,
      required this.onSelect,
      required this.onEdit,
      required this.onVerify,
      required this.onAdd});
  final List<Map<String, dynamic>> addresses;
  final String selectedId;
  final ValueChanged<Map<String, dynamic>> onSelect, onEdit, onVerify;
  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    return DomlyCard(
        child: Material(
            type: MaterialType.transparency,
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Мои квартиры'.tr(),
                  style: const TextStyle(
                      fontSize: 18, fontWeight: FontWeight.w700)),
              for (final address in addresses)
                Column(children: [
                  ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: Icon(address['addressId'] == selectedId
                          ? Icons.radio_button_checked
                          : Icons.radio_button_off),
                      title: Text(apartmentLabel(address)),
                      subtitle: Text('{area} м² · {status}'.tr(params: {
                        'area': '${address['area'] ?? 0}',
                        'status': (address['areaVerified'] == true
                                ? 'Площадь подтверждена'
                                : 'Площадь не подтверждена')
                            .tr(),
                      })),
                      onTap: () => onSelect(address)),
                  Wrap(spacing: 8, children: [
                    TextButton(
                        onPressed: () => onEdit(address),
                        child: Text('Изменить'.tr())),
                    TextButton(
                        onPressed: () => onVerify(address),
                        child: Text('Подтвердить площадь'.tr())),
                  ]),
                ]),
              TextButton.icon(
                  icon: const Icon(Icons.add),
                  label: Text('Добавить квартиру'.tr()),
                  onPressed: onAdd),
            ])));
  }
}
