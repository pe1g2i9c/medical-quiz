import { Link } from 'react-router-dom';

export default function HomePage() {
  return (
    <section className="home">
      <h2 className="home-title">Medical Quiz</h2>
      <p className="home-text">解剖図や標本写真などの画像を使って、医学の用語や構造を練習できるクイズアプリです。</p>
      <p className="home-text">画像のある位置や範囲を示して「この構造は何?」を答える。選択問題と、自分で入力する解答形式のどちらでも解けます。</p>
      <p className="home-text">自分でクイズを作成して公開すれば、友人やクラスメイトと共有できます。正答率はマイページで確認できます。</p>
      <Link className="btn primary home-cta" to="/quiz">クイズに挑戦</Link>
    </section>
  );
}
