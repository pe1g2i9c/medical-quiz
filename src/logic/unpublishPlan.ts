import { AppError } from '../db/errors';
import { isValidPublicDeck, ownerSub, publicDeckPrefix, type PublicDeckLike } from './publicCheck';

export interface DeckRef {
  id: string;
  publishedDeckId?: string;
  pendingPublicId?: string;
}

export interface UnpublishDeps {
  sub: string;
  /** published/<identityId>/<pubId>/ 配下の全オブジェクトのパス(nextToken を最後まで辿る) */
  listObjects(pubId: string): Promise<string[]>;
  getPublicDeck(pubId: string): Promise<PublicDeckLike | undefined>;
  /** 自分の ImageItem の id(指定デッキ群) */
  listImageIdsOfDecks(deckIds: string[]): Promise<string[]>;
  /** 検証を通った自分の PublicImage の id(GSI。遅延ありうる) */
  listOwnedPublicImageIds(pubId: string, pd: PublicDeckLike | undefined): Promise<string[]>;
  /** 自分名義の PublicImage だけを削除する。無ければ何もしない。失敗は throw */
  deleteImageRecord(id: string): Promise<void>;
  /** S3 オブジェクトの削除。失敗は throw */
  removeObject(path: string): Promise<void>;
  deletePublicDeck(pubId: string): Promise<void>;
  listOwnDeckRefs(): Promise<DeckRef[]>;
  clearDeckRefs(deckId: string): Promise<void>;
}

const lastSegment = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/**
 * 公開の取り消し(厳格・再実行可)。順序:
 * 1) S3 一覧 2) PublicImage 削除 3) S3 削除 4) PublicDeck 削除 5) Deck の参照クリア。
 * どこかで throw したら以降は実行しない(Deck の参照が残るので再実行できる)。
 */
export async function runUnpublish(deps: UnpublishDeps, pubId: string): Promise<{ objects: number; images: number }> {
  if (!pubId.startsWith(publicDeckPrefix(deps.sub))) throw new AppError('validation', '自分の公開クイズではありません');

  const objs = await deps.listObjects(pubId);
  const pd = await deps.getPublicDeck(pubId);
  if (pd && (!isValidPublicDeck(pd) || ownerSub(pd.owner) !== deps.sub)) {
    throw new AppError('validation', '自分の公開クイズではありません');
  }
  const refs = await deps.listOwnDeckRefs();
  const mine = refs.filter((r) => r.publishedDeckId === pubId || r.pendingPublicId === pubId);

  const ids = new Set<string>();
  for (const imageId of await deps.listImageIdsOfDecks(mine.map((r) => r.id))) ids.add(`${pubId}-${imageId}`);
  for (const o of objs) ids.add(`${pubId}-${lastSegment(o)}`);
  for (const id of await deps.listOwnedPublicImageIds(pubId, pd)) ids.add(id);

  for (const id of ids) await deps.deleteImageRecord(id);
  for (const o of objs) await deps.removeObject(o);
  if (pd) await deps.deletePublicDeck(pubId);
  for (const r of mine) await deps.clearDeckRefs(r.id);
  return { objects: objs.length, images: ids.size };
}
