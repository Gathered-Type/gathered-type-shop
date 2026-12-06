"use client";

import { useCallback, useRef, useState } from "react";
import { StaffDialog } from "./staff-dialog";
import { Button } from "./ui/button";

type Prompt = {
  title: string;
  description: string;
  action: string;
  destructive?: boolean;
};

type RequestConfirmation = (prompt: Prompt) => Promise<boolean>;
export function useStaffConfirmationDialog() {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const resolve = useRef<((confirmed: boolean) => void) | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  const confirm = useCallback<RequestConfirmation>((next) => {
    if (resolve.current) return Promise.resolve(false);
    return new Promise((answer) => {
      resolve.current = answer;
      setPrompt(next);
    });
  }, []);

  function answer(confirmed: boolean) {
    const finish = resolve.current;
    resolve.current = null;
    setPrompt(null);
    finish?.(confirmed);
  }

  return {
    confirm,
    dialog: prompt ? (
      <StaffDialog
        title={prompt.title}
        confirmation={{ description: prompt.description, safeAction: cancel }}
        busy={false}
        onClose={() => answer(false)}
      >
        <div className="staff-confirm-actions">
          <Button
            ref={cancel}
            type="button"
            variant="outline"
            onClick={() => answer(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant={prompt.destructive ? "destructive" : "default"}
            className={
              prompt.destructive
                ? undefined
                : "bg-[#202622] text-white hover:bg-[#343c37]"
            }
            onClick={() => answer(true)}
          >
            {prompt.action}
          </Button>
        </div>
      </StaffDialog>
    ) : null,
  };
}
