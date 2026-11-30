// 公開レコードの所有者照合(純粋関数。Amplify 非依存)
export interface PublicDeckLike {
  id: string;
  owner: string;
}
export interface PublicImageLike {
  id: string;
  owner: string;
  publicDeckId: string;
  sourceImageId: string;
  storagePath: string;
}

/** owner は `<sub>::<username>` */
export const ownerSub = (owner: string): string => owner.split('::')[0];

export const publicDeckPrefix = (sub: string): string => `pub-${sub}-`;

export function isValidPublicDeck(r: PublicDeckLike): boolean {
  return typeof r.id === 'string' && typeof r.owner === 'string' && r.owner !== '' && r.id.startsWith(publicDeckPrefix(ownerSub(r.owner)));
}

export function isValidPublicImage(img: PublicImageLike, deck: PublicDeckLike): boolean {
  return (
    img.owner === deck.owner &&
    img.publicDeckId === deck.id &&
    img.id.startsWith(deck.id + '-') &&
    img.storagePath.startsWith('published/') &&
    img.storagePath.endsWith('/' + deck.id + '/' + img.sourceImageId) &&
    !img.storagePath.includes('..')
  );
}

export const isMine = (info: { ownerSub: string }, sub: string): boolean => info.ownerSub === sub;
