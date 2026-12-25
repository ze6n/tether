import React, { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  RotateLeft01Icon,
  Alert02Icon,
} from "@hugeicons/core-free-icons";
import { Button } from "ui";
import type { HostVerificationRequest } from "../types";

interface HostVerificationModalProps {
  request: HostVerificationRequest | null;
  onResolved: () => void;
  onStartOver?: (request: HostVerificationRequest) => void;
}

export const HostVerificationModal: React.FC<HostVerificationModalProps> = ({
  request,
  onResolved,
  onStartOver,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [timeLeft, setTimeLeft] = useState(30);
  const [isTimedOut, setIsTimedOut] = useState(false);

  useEffect(() => {
    if (!request) {
      setTimeLeft(30);
      setIsTimedOut(false);
      return;
    }

    setTimeLeft(30);
    setIsTimedOut(false);

    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setIsTimedOut(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [request?.verificationId]);

  if (!request) return null;

  const isMismatch = request.status === "mismatch";

  const handleAction = async (action: "accept_save" | "reject") => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await invoke("respond_host_verification", {
        verificationId: request.verificationId,
        action,
      });
    } catch (err) {
      console.error("Failed to respond to host verification:", err);
    } finally {
      setSubmitting(false);
      onResolved();
    }
  };

  const handleStartOver = () => {
    const req = request;
    onResolved();
    onStartOver?.(req);
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-[440px] rounded-2xl border border-border/80 shadow-2xl overflow-hidden bg-card text-card-foreground select-none p-6 space-y-5">
        {isTimedOut ? (
          /* Timed out state */
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted/60 text-muted-foreground">
                <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} className="size-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold tracking-tight text-foreground font-heading">
                  Connection timed out
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Host key verification window expired before confirmation.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => onResolved()}
                className="cursor-pointer"
              >
                Close
              </Button>
              <Button
                size="sm"
                onClick={handleStartOver}
                className="gap-1.5 cursor-pointer"
              >
                <HugeiconsIcon icon={RotateLeft01Icon} strokeWidth={2} className="size-3.5" />
                <span>Start Over</span>
              </Button>
            </div>
          </div>
        ) : (
          /* Active Prompt matching clean Termius layout */
          <>
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold tracking-tight text-foreground font-heading">
                  {isMismatch
                    ? "Remote host identification has changed"
                    : "Are you sure you want to connect?"}
                </h2>
                <span className="text-[11px] font-mono text-muted-foreground tabular-nums shrink-0">
                  {timeLeft}s
                </span>
              </div>
            </div>

            <div className="space-y-3.5 text-xs text-foreground/90 leading-relaxed">
              <p>
                The authenticity of{" "}
                <span className="font-semibold text-foreground font-mono">
                  {request.hostname}
                </span>{" "}
                can not be established.
              </p>

              <div>
                <div className="text-xs text-muted-foreground">
                  {request.keyType} fingerprint is SHA256:
                </div>
                <div className="mt-1 font-mono text-foreground break-all select-all text-xs bg-muted/20 p-2.5 rounded-xl border border-border/40">
                  {request.fingerprint.replace(/^SHA256:/i, "")}
                </div>
              </div>

              {isMismatch && request.previousFingerprint && (
                <div>
                  <div className="text-xs text-destructive font-medium">
                    Previously saved fingerprint:
                  </div>
                  <div className="mt-1 font-mono text-muted-foreground break-all select-all text-xs bg-destructive/5 p-2.5 rounded-xl border border-destructive/20">
                    {request.previousFingerprint.replace(/^SHA256:/i, "")}
                  </div>
                </div>
              )}

              <p className="text-xs text-foreground/90 pt-1">
                {isMismatch
                  ? "Do you want to replace it in the list of known hosts?"
                  : "Do you want to add it to the list of known hosts?"}
              </p>
            </div>

            {/* Actions: Close (reject) and Add and continue (accept_save) */}
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleAction("reject")}
                disabled={submitting}
                className="cursor-pointer"
              >
                Close
              </Button>
              <Button
                variant={isMismatch ? "destructive" : "default"}
                size="sm"
                onClick={() => handleAction("accept_save")}
                disabled={submitting}
                className="cursor-pointer"
              >
                {isMismatch ? "Replace and continue" : "Add and continue"}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
