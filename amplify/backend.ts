import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { storage } from './storage/resource';

const backend = defineBackend({ auth, data, storage });

// ゲスト(未認証)IDを無効化する(公式手順)
backend.auth.resources.cfnResources.cfnIdentityPool.allowUnauthenticatedIdentities = false;
