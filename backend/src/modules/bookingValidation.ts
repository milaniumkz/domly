import {ApiError} from '../common/api';

/** Earliest selectable service day: tomorrow in Kazakhstan. */
export function earliestBookingDate(now = Date.now()): string {
  return new Date(now + (5 + 24) * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function isBookableDate(date: string, now = Date.now()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const calendar = new Date(date + 'T00:00:00Z');
  return Number.isFinite(calendar.getTime()) && calendar.toISOString().slice(0, 10) === date &&
    date >= earliestBookingDate(now);
}

/** At 21:00 Astana time, tomorrow's starts before noon close for new bookings. */
export function isBookableStart(date: string, time: string, now = Date.now()): boolean {
  if (!isBookableDate(date, now) || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) return false;
  if (!fitsBookingHours(time, 1)) return false;
  const local = new Date(now + 5 * 60 * 60 * 1000);
  return date !== earliestBookingDate(now) || local.getUTCHours() < 21 || time >= '12:00';
}

/** Service dates are local to Kazakhstan (UTC+5), independently of server TZ. */
export function validateBookingStart(date: unknown, time: unknown, now = Date.now()) {
  const day = String(date ?? '');
  const clock = String(time ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(clock)) {
    throw new ApiError(400, 'invalid_order_time', 'Выберите корректные дату и время уборки.');
  }
  const calendar = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) {
    throw new ApiError(400, 'invalid_order_time', 'Выберите корректную дату уборки.');
  }
  if (day < earliestBookingDate(now)) {
    throw new ApiError(400, 'booking_from_tomorrow', 'Заказать уборку можно только с завтрашнего дня. Выберите другую дату.');
  }
  validateBookingHours(clock, 1);
  if (!isBookableStart(day, clock, now)) {
    throw new ApiError(400, 'next_morning_booking_closed', 'После 21:00 по Астане уборку на завтра можно заказать с 12:00. Выберите более позднее время или другую дату.');
  }
  const timestamp = Date.parse(day + 'T' + (clock.length === 5 ? clock + ':00' : clock) + '+05:00');
  if (!Number.isFinite(timestamp) || timestamp <= now) {
    throw new ApiError(400, 'past_order_time', 'Выберите будущие дату и время уборки.');
  }
}

/** Preserve the estimated duration; only the start is restricted to 10:00–18:00. */
export function fitsBookingHours(start: string, durationMinutes: number): boolean {
  if (!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(start)) return false;
  const [hour, minute] = start.split(':').map(Number);
  const minutes = hour * 60 + minute;
  return Number.isFinite(durationMinutes) && durationMinutes > 0 &&
    minutes >= 10 * 60 && minutes <= 18 * 60;
}
export function validateBookingHours(start: string, durationMinutes: number) {
  if (!fitsBookingHours(start, durationMinutes)) {
    throw new ApiError(400, 'invalid_order_time', 'Начало уборки — с 10:00 до 18:00 включительно. Выберите другое время начала.');
  }
}

/** Renovation needs a full 24 hours, rather than merely the next calendar day. */
export function hasBookingLeadTime(date: string, time: string, leadHours: number, now = Date.now()): boolean {
  const clock = time.length === 5 ? time + ':00' : time;
  return Date.parse(`${date}T${clock}+05:00`) >= now + leadHours * 3600000;
}
export function validateBookingLeadTime(date: string, time: string, leadHours: number, now = Date.now()) {
  if (!hasBookingLeadTime(date, time, leadHours, now)) {
    throw new ApiError(400, 'renovation_booking_24_hours', 'Уборку после ремонта можно заказать не менее чем за 24 часа до начала. Выберите более позднее время.');
  }
}

export const specialCleaningStartTimes = ['09:00', '10:00', '11:00', '12:00'] as const;

// Local calendar dates, not a recurring Saturday restriction.
export const fullSpecialCleaningDates = ['2026-12-26'];
export function assertSpecialDateAvailable(day: string) {
  if (fullSpecialCleaningDates.includes(day)) {
    throw new ApiError(409, 'special_cleaning_fully_booked',
      'На эту дату всё занято. Выберите другой день.');
  }
}

export function earliestSpecialCleaningDate(now = Date.now()): string {
  let day = earliestBookingDate(now + 24 * 60 * 60 * 1000);
  while (fullSpecialCleaningDates.includes(day)) {
    day = new Date(Date.parse(day+'T00:00:00Z') + 86400000).toISOString().slice(0,10);
  }
  return day;
}

export function validateSpecialCleaningBooking(date: unknown, time: unknown, now = Date.now()) {
  const day = String(date ?? '');
  assertSpecialDateAvailable(day);
  if (!isBookableDate(day, now) || day < earliestSpecialCleaningDate(now)) {
    throw new ApiError(400, 'special_cleaning_from_day_after_tomorrow',
      'Специальную уборку можно забронировать начиная с послезавтра.');
  }
  if (!/^(09|10|11|12):00(?::00)?$/.test(String(time ?? ''))) {
    throw new ApiError(400, 'special_cleaning_start_time',
      'Для специальной уборки выберите 09:00, 10:00, 11:00 или 12:00.');
  }
}

// Zero leaves the end date to package validity and actual shifts.
export function validBookingDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3650;
}

export function bookingLimit(days: unknown, now = Date.now()): string | null {
  if (!validBookingDays(days) || !days) return null;
  return earliestBookingDate(now + (days - 1) * 86400000);
}

export function checkBookingLimit(date: string, limit: string | null) {
  if (limit && date > limit) {
    throw new ApiError(409,'booking_too_far','Запись на эту дату ещё не открыта.');
  }
}
