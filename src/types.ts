export interface Deck {
  id: string;
  name: string;
  createdAt: number;
  genre?: string;
  /** 公開コピーがあるときの公開デッキID */
  publishedDeckId?: string;
}
/** 旧形式の矩形範囲(読み込み専用、新規作成は不可)。画像左上を原点とする0〜1の正規化座標 */
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** 矢印の範囲。0〜1の正規化座標、from < to。v: from/to は y、at は x。h: from/to は x、at は y */
export interface Span {
  axis: 'v' | 'h';
  from: number;
  to: number;
  at: number;
}
export interface Pin {
  id: string;
  x: number;
  y: number;
  label: string;
  note?: string;
  /** 範囲指定。あるとき x,y は範囲の中心 */
  area?: Area;
  /** 矢印の範囲。あるとき x,y は範囲の中心(area より優先) */
  span?: Span;
}
export interface ImageRecord {
  id: string;
  deckId: string;
  name: string;
  mimeType: string;
  pins: Pin[];
  createdAt: number;
  /** S3 上のパス(private-images/… または published/…) */
  storagePath: string;
  sizeBytes?: number;
  /** 公開デッキの画像(読み取り専用) */
  isPublic?: boolean;
}
/** 'locate' は旧バージョンの履歴専用(新規作成はしない) */
export type QuizMode = 'identify' | 'locate';
export type AnswerFormat = 'choice' | 'typed';
export interface AnswerRecord {
  id?: string;
  deckId: string;
  imageId: string;
  pinId: string;
  mode: QuizMode;
  /** 解答形式。旧履歴には無い */
  format?: AnswerFormat;
  correct: boolean;
  timestamp: number;
  /** deckId が公開デッキのID */
  isPublicDeck?: boolean;
}
export interface PublicDeckInfo {
  id: string;
  name: string;
  genre?: string;
  authorName: string;
  publishedAt: number;
  imageCount: number;
  pinCount: number;
  /** 所有者照合専用(画面には出さない)。生の値 <sub>::<username> */
  owner: string;
  ownerSub: string;
}
export type ExportImage = Omit<ImageRecord, 'storagePath' | 'sizeBytes' | 'isPublic'> & { dataUrl: string };
export interface ExportFile {
  version: 1;
  exportedAt: number;
  decks: Deck[];
  images: ExportImage[];
  history: AnswerRecord[];
}
