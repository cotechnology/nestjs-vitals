/** Anahtar: `GET /orders/:id`. Değer: milisaniye. */
export const SLOW_REQUEST = 'slow_request';
/** Anahtar: kişinin numarası. Değer: milisaniye. */
export const USER_REQUEST = 'user_request';
/** Anahtarın ilk satırı sorguyu çalıştıran dosya (bulunamazsa boş), geri kalanı SQL. Değer: milisaniye. */
export const SLOW_QUERY = 'slow_query';

export const DEFAULT_SLOW_AFTER_MS = 1_000;
