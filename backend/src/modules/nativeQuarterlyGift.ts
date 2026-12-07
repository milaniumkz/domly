interface GiftOffer {
  months: number;
  matchingMonthly?: boolean;
  cleanings: number | string;
}

interface CatalogPackage {
  months: number;
  name_ru: string;
  name_kk?: string | null;
  features?: Record<string, unknown>;
  gift_offers?: GiftOffer[];
}

export function withNativeQuarterlyGift<T extends CatalogPackage>(pkg: T): T {
  const offers = pkg.gift_offers;
  if (Number(pkg.months) !== 3 || !offers?.length) return pkg;

  const visits = [2, 4, 8];
  const counts = visits.map(monthly => offers.reduce((total, offer) =>
    total + (offer.matchingMonthly ? monthly * Number(offer.months) : Math.round(Number(offer.cleanings))),
    0));
  if (!counts.every(count => Number.isSafeInteger(count) && count > 0)) return pkg;

  const prefix = '🎁 +' + [...new Set(counts)].join('/') + ' · ';
  const breakdown = visits.map((monthly, index) => `${monthly} → +${counts[index]}`).join(', ');
  const info = {
    ru: `Уборок в месяц → уборок в подарок: ${breakdown}.`,
    kk: `Айына тазалау саны → сыйлыққа берілетін тазалау саны: ${breakdown}.`,
  };
  const features = pkg.features ?? {};
  const previous = (features.shortInfoLocales ?? {}) as Record<string, unknown>;
  const shortInfoLocales = Object.fromEntries(Object.entries(info).map(([locale, text]) => [
    locale,
    [text, previous[locale] ?? features.shortInfo].filter(Boolean).join('\n\n'),
  ]));

  return {
    ...pkg,
    name_ru: prefix + pkg.name_ru,
    name_kk: prefix + (pkg.name_kk || pkg.name_ru),
    features: {...features, shortInfo: shortInfoLocales.ru, shortInfoLocales},
  };
}
