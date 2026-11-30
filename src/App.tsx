import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import HomePage from './pages/HomePage';
import Layout from './components/Layout';
import DeckPage from './pages/DeckPage';
import PinEditorPage from './pages/PinEditorPage';
import QuizPage from './pages/QuizPage';
import QuizStartPage from './pages/QuizStartPage';
import MyPage from './pages/MyPage';
import DataPage from './pages/DataPage';
import AuthGate from './components/AuthGate';
import LegalLayout from './components/LegalLayout';
import TermsPage from './pages/TermsPage';
import PrivacyPage from './pages/PrivacyPage';

export default function App() {
  return (
    <HashRouter>
      <Routes>
        {/* ログイン不要の法務ページ */}
        <Route element={<LegalLayout />}>
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
        </Route>
        {/* ここから先はログイン必須 */}
        <Route element={<AuthGate />}>
          <Route element={<Layout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/library" element={<Navigate to="/mypage" replace />} />
            <Route path="/deck/:deckId" element={<DeckPage />} />
            <Route path="/deck/:deckId/image/:imageId" element={<PinEditorPage />} />
            <Route path="/deck/:deckId/quiz/:mode" element={<QuizPage />} />
            <Route path="/quiz" element={<QuizStartPage />} />
            <Route path="/quiz/:mode" element={<QuizPage />} />
            <Route path="/shared/*" element={<Navigate to="/quiz" replace />} />
            <Route path="/mypage" element={<MyPage />} />
            <Route path="/stats" element={<Navigate to="/mypage" replace />} />
            <Route path="/data" element={<DataPage />} />
            <Route path="*" element={<p>ページが見つかりません。</p>} />
          </Route>
        </Route>
      </Routes>
    </HashRouter>
  );
}
