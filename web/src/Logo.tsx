import ring from './livenote/mira-face.png';
import { PROPS } from './livenote/mira.ts';

/** LiveNote's Mira, with a board floating over its head: the mark of the product, apart from the icon that boards use. */
export const Logo = () => (
  <span className="mira-face logo" data-kind="board" aria-hidden="true">
    <img src={ring} alt="" draggable={false} />
    <span className="mira-eye l"><i /></span>
    <span className="mira-eye r"><i /></span>
    <span className="mira-prop" dangerouslySetInnerHTML={{ __html: PROPS.board }} />
  </span>
);
