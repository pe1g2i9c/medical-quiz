import { defineAuth } from '@aws-amplify/backend';

export const auth = defineAuth({
  loginWith: {
    email: {
      verificationEmailStyle: 'CODE',
      verificationEmailSubject: '【Medical Quiz】確認コード',
      verificationEmailBody: (createCode) => `Medical Quizの確認コードは ${createCode()} です。`,
    },
  },
});
