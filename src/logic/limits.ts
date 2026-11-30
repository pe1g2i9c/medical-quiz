// 入力・公開に関する上限(信頼境界の検証用)
export const DECK_NAME_MAX = 100;
export const GENRE_MAX = 50;
export const IMAGE_NAME_MAX = 200;
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;

export const PINS_MAX = 200;
export const PINS_MAX_BYTES = 250_000;
export const PIN_ID_MAX = 100;
export const PIN_LABEL_MAX = 200;
export const PIN_NOTE_MAX = 2000;

export const NICKNAME_MAX = 20;
export const AUTHOR_NAME_MAX = 20;

export const HISTORY_ID_MAX = 200;
export const HISTORY_FUTURE_MS = 86_400_000;

export const IMPORT_FILE_MAX_BYTES = 100 * 1024 * 1024;
export const IMPORT_DECKS_MAX = 100;
export const IMPORT_IMAGES_MAX = 200;
export const IMPORT_HISTORY_MAX = 20_000;

export const PUBLISH_IMAGES_MAX = 50;
export const PUBLISH_BYTES_MAX = 100 * 1024 * 1024;
export const PUBLISH_DECKS_MAX = 20;

export const URL_IDS_MAX = 50;
export const URL_ID_RE = /^[A-Za-z0-9_-]{1,200}$/;
