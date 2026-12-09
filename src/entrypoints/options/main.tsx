import { createRoot } from 'react-dom/client';
import { applyLang, t } from '../../shared/i18n';
import '../../ui/theme.css';
import '../../ui/page.css';
import { Options } from './Options';

document.title = t('settingsPageTitle');
applyLang();
createRoot(document.getElementById('root')!).render(<Options />);
