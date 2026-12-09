import { createRoot } from 'react-dom/client';
import { applyLang } from '../../shared/i18n';
import '../../ui/theme.css';
import './popup.css';
import { Popup } from './Popup';

applyLang();
createRoot(document.getElementById('root')!).render(<Popup />);
