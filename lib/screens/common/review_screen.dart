import 'package:flutter/material.dart';
import '../../quality/quality.dart';
import '../../services/firestore_data_service.dart';
import '../../localization/translation_controller.dart';

class ReviewScreen extends StatefulWidget {
  const ReviewScreen({super.key, required this.orderId, this.reviews});

  final String orderId;
  final Stream<List<Map<String, dynamic>>>? reviews;

  @override
  State<ReviewScreen> createState() => _ReviewScreenState();
}

class _ReviewScreenState extends State<ReviewScreen> {
  late final reviews =
      widget.reviews ?? FirestoreDataService.instance.reviewsStream();
  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: Text('Оценка уборки'.tr())),
      body: StreamBuilder<List<Map<String, dynamic>>>(
          stream: reviews,
          builder: (context, snapshot) {
            final own = (snapshot.data ?? []).where((r) =>
                (r['orderId'] ?? r['id']) == widget.orderId &&
                (r['authorRole'] ?? r['author_role'] ?? 'customer') ==
                    'customer');
            return ListView(padding: const EdgeInsets.all(22), children: [
              if (own.isNotEmpty) ...[
                Text('Ваш отзыв сохранен и уже учтен в системе.'.tr()),
                Text("${own.first['rating']} ★",
                    style: Theme.of(context).textTheme.headlineSmall),
                Text((own.first['text'] ?? own.first['comment'] ?? '')
                    .toString()),
                for (final trait in [
                  ...?own.first['positiveTraits'] as List?,
                  ...?own.first['negativeTraits'] as List?
                ])
                  Text(trait.toString())
              ] else
                FilledButton(
                    onPressed: () => openOrderRating(context, widget.orderId),
                    child: Text('Отправить отзыв'.tr()))
            ]);
          }));
}
