import { Check } from "lucide-react";
export function WizardSteps({
  steps,
  current,
}: {
  steps: string[];
  current: number;
}) {
  return (
    <ol
      className="staff-wizard-steps"
      aria-label={`Step ${current + 1} of ${steps.length}: ${steps[current]}`}
    >
      {steps.map((label, i) => (
        <li
          key={label}
          aria-current={i === current ? "step" : undefined}
          className={i < current ? "is-complete" : ""}
        >
          <span aria-hidden="true">
            {i < current ? <Check size={16} /> : i + 1}
          </span>
          <strong>{label}</strong>
          {i === current ? <span className="sr-only">Current step</span> : null}
        </li>
      ))}
    </ol>
  );
}
