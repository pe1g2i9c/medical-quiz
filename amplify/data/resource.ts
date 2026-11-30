import { a, defineData, type ClientSchema } from '@aws-amplify/backend';

// owner は allow.owner() が自動で設定する。フィールド単位のルールを付けると create が Unauthorized になるため付けない(deploy 1 回目の検証で判明)
const ownerField = () => a.string();
const publicOwnerField = () => a.string();

const schema = a.schema({
  Deck: a
    .model({
      owner: ownerField(),
      userKey: a.string().required(),
      name: a.string().required(),
      genre: a.string(),
      publishedDeckId: a.id(),
      pendingPublicId: a.id(),
      createdMs: a.float().required(),
    })
    .secondaryIndexes((index) => [index('userKey').queryField('listDecksByUser')])
    .authorization((allow) => [allow.owner()]),

  ImageItem: a
    .model({
      owner: ownerField(),
      userKey: a.string().required(),
      deckId: a.id().required(),
      name: a.string().required(),
      mimeType: a.string().required(),
      storagePath: a.string().required(),
      sizeBytes: a.integer(),
      pins: a.json().required(),
      createdMs: a.float().required(),
    })
    .secondaryIndexes((index) => [
      index('userKey').queryField('listImageItemsByUser'),
      index('deckId').queryField('listImageItemsByDeck'),
    ])
    .authorization((allow) => [allow.owner()]),

  AnswerRecord: a
    .model({
      owner: ownerField(),
      userKey: a.string().required(),
      deckId: a.id().required(),
      imageId: a.id().required(),
      pinId: a.string().required(),
      mode: a.string().required(),
      format: a.string(),
      correct: a.boolean().required(),
      timestamp: a.float().required(),
      isPublicDeck: a.boolean(),
    })
    .secondaryIndexes((index) => [index('userKey').sortKeys(['deckId']).queryField('listAnswersByUserAndDeck')])
    .authorization((allow) => [allow.owner()]),

  PublicDeck: a
    .model({
      owner: publicOwnerField(),
      name: a.string().required(),
      genre: a.string(),
      authorName: a.string().required(),
      publishedAt: a.float().required(),
      imageCount: a.integer().required(),
      pinCount: a.integer().required(),
    })
    .authorization((allow) => [allow.owner(), allow.authenticated().to(['read'])]),

  PublicImage: a
    .model({
      owner: publicOwnerField(),
      publicDeckId: a.id().required(),
      sourceImageId: a.id().required(),
      name: a.string().required(),
      mimeType: a.string().required(),
      storagePath: a.string().required(),
      pins: a.json().required(),
      createdMs: a.float().required(),
    })
    .secondaryIndexes((index) => [index('publicDeckId').queryField('listPublicImagesByDeck')])
    .authorization((allow) => [allow.owner(), allow.authenticated().to(['read'])]),
});

export type Schema = ClientSchema<typeof schema>;
export const data = defineData({ schema, authorizationModes: { defaultAuthorizationMode: 'userPool' } });
