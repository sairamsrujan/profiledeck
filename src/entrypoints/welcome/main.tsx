import { createRoot } from 'react-dom/client';
import { applyLang, t } from '../../shared/i18n';
import '../../ui/theme.css';
import '../../ui/page.css';
import { Welcome } from './Welcome';

document.title = t('welcomePageTitle');
applyLang();
createRoot(document.getElementById('root')!).render(<Welcome />);
