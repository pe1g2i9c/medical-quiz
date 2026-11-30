import { defineStorage } from '@aws-amplify/backend';

export const storage = defineStorage({
  name: 'anatomyQuizImages',
  access: (allow) => ({
    'private-images/{entity_id}/*': [allow.entity('identity').to(['read', 'write', 'delete'])],
    'published/{entity_id}/*': [
      allow.entity('identity').to(['read', 'write', 'delete']),
      allow.authenticated.to(['read']),
    ],
  }),
});
