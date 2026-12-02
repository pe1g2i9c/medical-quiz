# 公開手順(AWS Amplify Hosting)

GitHub リポジトリ `pe1g2i9c/medical-quiz` の `main` ブランチを AWS Amplify Hosting につなぎ、push のたびにバックエンド(Cognito / AppSync + DynamoDB / S3)とフロントエンドを自動デプロイします。この文書は、プロジェクトの持ち主が AWS コンソールで 1 回だけ行う設定の手順です。

## 構成のメモ

- ビルド設定: リポジトリ直下の `amplify.yml`。バックエンドは `npx ampx pipeline-deploy --branch $AWS_BRANCH --app-id $AWS_APP_ID` でデプロイされ、そのときに `amplify_outputs.json` が生成されます。その後、フロントエンドが `npm run build` で `dist/` を作ります。
- `amplify_outputs.json` は `.gitignore` 済みです。リポジトリには含めず、ビルドのたびに生成されます。
- Node.js は 22(`.nvmrc`、`amplify.yml` の `nvm install 22 && nvm use 22`)。依存パッケージの一部が Node 22.15 以上を要求するため、22 を使います。
- ルーティングは HashRouter(`/#/quiz` など)です。ブラウザのリロードでもサーバーには `/` だけが送られるため、**SPA 用のリライトルールは不要**です。将来 BrowserRouter に変えた場合は、Amplify コンソールの「Rewrites and redirects」に次の設定が必要です。
  - 送信元: `</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp)$)([^.]+$)/>`
  - ターゲット: `/index.html`
  - タイプ: 200 (Rewrite)
- 本番バックエンドは、sandbox とは別のものが新しく作られます。

## 1. Amplify アプリを作る

1. AWS コンソールにサインインし、リージョンを**アジアパシフィック(東京) ap-northeast-1**にします。
2. 「AWS Amplify」を開き、「Create new app」を選びます。
3. ソースに「GitHub」を選び、「Next」を押します。初回は GitHub の認可画面が出るので、Amplify に許可を与えます(対象はこのリポジトリだけにするのがおすすめです)。
4. リポジトリ `pe1g2i9c/medical-quiz`、ブランチ `main` を選びます。
5. ビルド設定の画面で、リポジトリの `amplify.yml` が検出されていることを確認します。
6. サービスロールは、「Create and use a new service role」で自動作成します。
7. 内容を確認し、「Save and deploy」を押します。初回のデプロイには数分から十数分かかります。

## 2. 公開 URL を確認する

デプロイが成功すると、アプリの画面(ブランチ `main` の行)に `https://main.<アプリID>.amplifyapp.com` の形式の URL が表示されます。この URL を開いて、ログイン画面が出ることを確認します。独自ドメインは、アプリの「Hosting」>「Custom domains」から後で追加できます。

## 3. 初回デプロイ後の確認

1. アプリの画面で、バックエンド(ブランチ `main`)のデプロイが成功していることを確認します。
2. 公開 URL でアカウントを作ります。確認コードのメールが届くことと、ログインできることを確認します。
3. Amplify コンソールの「Authentication」>「Users」(または Cognito コンソール)に、作ったユーザーが表示されることを確認します。
4. クイズを 1 つ作って画像を追加し、「/#/terms」と「/#/privacy」がログインなしで開けることも確認します。

## 4. メール送信の上限(Cognito 既定の送信元)

Cognito 既定のメール送信は、1 日あたり約 50 通までです。登録の確認コードやパスワード再設定のメールもこの上限に含まれます。多くの人が登録する場合は、Amazon SES への切り替えが必要です。大まかな手順は次のとおりです。

1. SES で送信元のドメインまたはメールアドレスを検証し、本番利用(サンドボックス解除)を申請します。
2. `amplify/auth/resource.ts` の `senders.email` に、検証済みの送信元を設定します。
3. `main` に push して再デプロイします。

## 5. 予算アラーム(AWS Budgets)

予期しない請求を早く知るため、AWS Budgets で月額の予算(例: 10 USD)を作り、80% と 100% のときにメールで通知するよう設定することをおすすめします。

## 6. 本番と sandbox の違い

- 本番のデータは**空**から始まります。sandbox のクイズや画像は自動では移りません。
- 移すには、sandbox 側にログインして「データ」ページで JSON を書き出し、本番側にログインして「追加読み込み」で読み込みます。アカウント(メールアドレス・パスワード)も別になるので、本番側で作り直してください。
- sandbox は、開発用の別のスタックです。`npx ampx sandbox` は本番に影響しません。

## 7. ロールバックと削除

- 直前の状態に戻したいときは、Git で問題のコミットを `git revert` して push します。Amplify コンソールの過去のビルドから「Redeploy this version」を選ぶと、フロントエンドだけを再配置できます。バックエンドは、その時点のコードで再デプロイされるわけではないため、確認してください。
- アプリを削除するには、Amplify コンソールで対象アプリの「App settings」>「General settings」>「Delete app」を実行します。
- **注意:** アプリの削除と、バックエンドの AWS リソース(Cognito ユーザープール、DynamoDB テーブル、S3 バケット)の扱いは、別に確認してください。公式ドキュメントでは、削除保護やバックアップを設定していないリソースは、スタックの削除と一緒に削除される前提です([Deletion protection and Backup resources](https://docs.amplify.aws/react/build-a-backend/add-aws-services/deletion-backup-resources/))。コミュニティの報告では、Amplify アプリを削除しても、一部の CloudFormation スタックや S3 バケットが残ることがあります。削除後は CloudFormation と S3 のコンソールで、残っているリソースを確認してください。
- 削除した Cognito ユーザープールは、復元できません。必要なデータは、削除前に「データ」ページで書き出しておいてください。
- 本番データを守りたい場合は、削除前にバックアップの方針を決めてください。

## 8. 法務文書について

`/terms`(利用規約)と `/privacy`(プライバシーポリシー)は**雛形**です。法的な助言ではありません。公開前に運営者が内容を読み、実際の運用に合っているかを確認してください。必要なら専門家に相談してください。連絡先は GitHub Issues です。メールアドレスは記載していません。

## 9. 既知の制限

- アカウントを自分で削除する機能はまだありません。利用者は GitHub Issues から削除を依頼することになります(個人情報を書かないよう案内しています)。
- 不適切な公開クイズを報告する画面はありません。運営者が気づいた場合や Issues で連絡を受けた場合に、手動で対応します。
- レート制限は、AWS の既定の制限だけです。独自のアクセス制限はありません。
- Cognito 既定のメール送信は 1 日約 50 通までです(上の「4」を参照)。
