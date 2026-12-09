import { useId, useState } from 'react';

/** A labelled on/off switch. Flips immediately; follows the stored value when it changes. */
export function Toggle(props: { label: string; help: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  const [on, setOn] = useState(props.checked);
  // Follow the stored value when it changes elsewhere (React's "adjust state on prop change").
  const [stored, setStored] = useState(props.checked);
  if (props.checked !== stored) {
    setStored(props.checked);
    setOn(props.checked);
  }
  return (
    <div className="toggle-row">
      <div className="toggle-text">
        <strong id={`${id}-l`}>{props.label}</strong>
        <span id={`${id}-h`}>{props.help}</span>
      </div>
      <label className="switch">
        <input
          type="checkbox"
          role="switch"
          checked={on}
          aria-checked={on}
          aria-labelledby={`${id}-l`}
          aria-describedby={`${id}-h`}
          onChange={(e) => {
            setOn(e.target.checked);
            props.onChange(e.target.checked);
          }}
        />
        <span />
      </label>
    </div>
  );
}
