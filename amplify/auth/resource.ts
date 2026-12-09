import { defineAuth } from '@aws-amplify/backend';

export const auth = defineAuth({
  loginWith: {
    email: {
      verificationEmailStyle: 'CODE',
      verificationEmailSubject: '【MedQuest】確認コード',
      verificationEmailBody: (createCode) => `MedQuestの確認コードは ${createCode()} です。`,
    },
  },
});
