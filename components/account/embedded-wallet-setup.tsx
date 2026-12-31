"use client";

/**
 * Wallet setup for a signed-in account with no wallet yet.
 * Creates a wallet on the device, shows the seed phrase once for backup, stores it
 * encrypted, or restores one from a seed phrase the user already has.
 * If a wallet already exists on this device it is shown, not silently
 * overwritten: replacing it needs an explicit, warned choice.
 */

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, KeyRound, Loader2, ShieldCheck, Trash2, TriangleAlert, Wallet } from "lucide-react";
import { lockEmbedded } from "@/lib/wallet/embedded-provider";
import {
  addressForMnemonic,
  createWallet,
  encryptWallet,
  isValidMnemonic,
  forgetWallet,
  loadWallet,
  MIN_PASSPHRASE_LENGTH,
  saveWallet,
} from "@/lib/wallet/embedded-wallet";

type Step = "intro" | "backup" | "passphrase" | "restore" | "done" | "restored";

const inputClass = "focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[13px] text-paper";

/** Which field a validation error belongs to, for aria-invalid/describedby.
 * Form-level failures (save/restore) return null and stay plain alerts. */
function errorField(error: string | null): "seed" | "passphrase" | "confirm" | null {
  if (!error) return null;
  if (/seed phrase/i.test(error)) return "seed";
  if (/do not match/i.test(error)) return "confirm";
  if (/at least/i.test(error)) return "passphrase";
  return null;
}

export function EmbeddedWalletSetup({ onDone }: { onDone?: (address: string) => void }) {
  const [step, setStep] = useState<Step>("intro");
  const [mnemonic, setMnemonic] = useState("");
  const [address, setAddress] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [restorePhrase, setRestorePhrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const [existing, setExisting] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  useEffect(() => {
    function sync() {
      setExisting(loadWallet()?.address ?? null);
    }
    sync();
    window.addEventListener("pluco-wallet-changed", sync);
    return () => window.removeEventListener("pluco-wallet-changed", sync);
  }, []);

  function start() {
    const wallet = createWallet();
    setMnemonic(wallet.mnemonic);
    setAddress(wallet.address);
    setError(null);
    setSaved(false);
    setCopied(false);
    setCopyFailed(false);
    setStep("backup");
  }

  async function copyMnemonic() {
    setCopyFailed(false);
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(mnemonic);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  }

  async function finish() {
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
      setError(`Use at least ${MIN_PASSPHRASE_LENGTH} characters.`);
      return;
    }
    if (passphrase !== confirm) {
      setError("The passphrases do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const stored = await encryptWallet(mnemonic, passphrase);
      saveWallet(stored);
      setMnemonic("");
      setPassphrase("");
      setConfirm("");
      setReplacing(false);
      setStep("done");
      onDone?.(stored.address);
    } catch {
      setError("Could not save the wallet on this device.");
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    const phrase = restorePhrase.trim().toLowerCase().replace(/\s+/g, " ");
    const words = phrase ? phrase.split(" ").length : 0;
    if (words !== 12 && words !== 24) {
      setError("Enter all 12 or 24 words of your seed phrase.");
      return;
    }
    if (!isValidMnemonic(phrase)) {
      setError("That seed phrase is not valid.");
      return;
    }
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
      setError(`Use at least ${MIN_PASSPHRASE_LENGTH} characters.`);
      return;
    }
    if (passphrase !== confirm) {
      setError("The passphrases do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setAddress(addressForMnemonic(phrase));
      const stored = await encryptWallet(phrase, passphrase);
      saveWallet(stored);
      setRestorePhrase("");
      setPassphrase("");
      setConfirm("");
      setReplacing(false);
      setStep("restored");
      onDone?.(stored.address);
    } catch {
      setError("Could not restore that wallet.");
    } finally {
      setBusy(false);
    }
  }

  if (step === "intro") {
    if (existing && !replacing) {
      return (
        <div className="rounded-2xl border border-line bg-surface p-6">
          <p className="eyebrow">Legacy device wallet</p>
          <h2 className="mt-3 flex items-center gap-2 text-[18px]"><Wallet size={18} aria-hidden="true" /> Wallet on this device</h2>
          <p className="mt-2 break-all font-mono text-[13px] text-paper">{existing}</p>
          <p className="mt-2 max-w-[460px] text-[13px] leading-6 text-body">
            This is the wallet stored on this device. Unlock it in the panel above to see balances and send.
            Creating or restoring another wallet here would replace it.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
              className="btn inline-flex items-center gap-1.5 text-[12px]"
            >
              <KeyRound size={13} aria-hidden="true" /> Scroll to unlock
            </button>
            <button
              type="button"
              onClick={() => { setError(null); setReplacing(true); }}
              className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px]"
            >
              <TriangleAlert size={13} aria-hidden="true" /> Replace this wallet…
            </button>
            {!confirmingRemove ? (
              <button
                type="button"
                onClick={() => setConfirmingRemove(true)}
                className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px]"
              >
                <Trash2 size={13} aria-hidden="true" /> Remove from device…
              </button>
            ) : null}
          </div>
          {confirmingRemove ? (
            <div role="alert" className="mt-4 max-w-[460px] rounded-lg border border-line bg-ink p-4">
              <p className="text-[13px] leading-6 text-body">
                Remove the encrypted wallet for {existing} from this device? Funds stay at that
                address on Base, but this device will no longer be able to unlock it. Only remove
                it if you have the seed phrase written down — without it, access is gone for good.
              </p>
              <div className="mt-3 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => {
                    lockEmbedded();
                    forgetWallet();
                    setConfirmingRemove(false);
                    setExisting(null);
                  }}
                  className="btn inline-flex items-center gap-1.5 text-[12px]"
                >
                  <Trash2 size={13} aria-hidden="true" /> Yes, remove from this device
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingRemove(false)}
                  className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px]"
                >
                  <ArrowLeft size={13} aria-hidden="true" /> Keep my wallet
                </button>
              </div>
            </div>
          ) : null}
        </div>
      );
    }
    return (
      <div className="rounded-2xl border border-line bg-surface p-6">
        <p className="eyebrow">Your wallet</p>
        <h2 className="mt-3 text-[18px]">Recover a legacy device wallet</h2>
        <p className="mt-2 max-w-[460px] text-[13px] leading-6 text-body">
          New wallets are created automatically when you continue with email from the Connect button. Only
          restore here if you already have a legacy device wallet seed phrase to recover funds from.
        </p>
        {existing ? (
          <p role="alert" className="mt-3 flex max-w-[460px] items-start gap-2 text-[12.5px] leading-6 text-gold">
            <TriangleAlert size={14} className="mt-1 shrink-0" aria-hidden="true" />
            Replacing the wallet on this device removes access to {existing} here. Only continue if you have its
            seed phrase written down; any funds stay at that address, not in the new wallet.
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-3">
          {existing ? (
            <button type="button" onClick={start} className="btn inline-flex items-center gap-1.5 text-[12px]">
              <Wallet size={13} aria-hidden="true" /> Create replacement wallet
            </button>
          ) : null}
          <button type="button" onClick={() => { setError(null); setStep("restore"); }} className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px]">
            <KeyRound size={13} aria-hidden="true" /> I already have a seed phrase
          </button>
          {existing ? (
            <button type="button" onClick={() => setReplacing(false)} className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px]">
              <ArrowLeft size={13} aria-hidden="true" /> Keep my current wallet
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  if (step === "backup") {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6">
        <p className="eyebrow">Backup</p>
        <h2 className="mt-3 text-[18px]">Write down these 12 words</h2>
        <p className="mt-2 max-w-[480px] text-[13px] leading-6 text-body">
          This is the only way to recover the wallet if you lose this device. It is shown once and never sent
          anywhere. Anyone with these words controls the wallet.
        </p>
        <ol className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label="Seed phrase words">
          {mnemonic.split(" ").map((word, index) => (
            <li key={index} className="rounded-lg border border-line bg-ink px-2 py-1.5 text-[12px] text-paper">
              <span className="mr-1.5 text-faint">{index + 1}.</span>{word}
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void copyMnemonic()}
            aria-label="Copy seed phrase"
            className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px]"
          >
            {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />} {copied ? "Copied" : "Copy"}
          </button>
          <span className="break-all font-mono text-[12px] text-mute">{address}</span>
        </div>
        {copyFailed ? (
          <p role="alert" className="mt-2 text-[12.5px] text-gold">Copy is unavailable in this browser. Write the words down instead.</p>
        ) : null}
        <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 py-2 text-[12.5px] text-body">
          <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
          I have written down my seed phrase
        </label>
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => { setMnemonic(""); setSaved(false); setStep("intro"); }}
            className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px]"
          >
            <ArrowLeft size={13} aria-hidden="true" /> Cancel
          </button>
          <button type="button" disabled={!saved} onClick={() => { setError(null); setStep("passphrase"); }} className="btn inline-flex items-center gap-1.5 text-[12px] disabled:opacity-40">
            Continue <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  if (step === "passphrase") {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6">
        <p className="eyebrow">Lock</p>
        <h2 className="mt-3 text-[18px]">Choose a passphrase for this device</h2>
        <p className="mt-2 max-w-[460px] text-[13px] leading-6 text-body">
          It encrypts the wallet here. pluco does not know it and cannot reset it; your seed phrase still restores
          the wallet if you forget it.
        </p>
        <form
          className="mt-4"
          onSubmit={(event) => { event.preventDefault(); void finish(); }}
        >
          <div className="grid max-w-[360px] gap-2">
            <label className="grid gap-1 text-[12px] text-mute">
              Passphrase
              <input
                id="embedded-passphrase"
                type="password"
                aria-invalid={errorField(error) === "passphrase" || undefined}
                aria-describedby={errorField(error) === "passphrase" ? "embedded-wallet-error" : undefined}
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
                placeholder={`Passphrase (${MIN_PASSPHRASE_LENGTH}+ characters)`}
                autoComplete="new-password"
                minLength={MIN_PASSPHRASE_LENGTH}
                required
                className={inputClass}
              />
            </label>
            <label className="grid gap-1 text-[12px] text-mute">
              Repeat passphrase
              <input
                id="embedded-passphrase-confirm"
                type="password"
                aria-invalid={errorField(error) === "confirm" || undefined}
                aria-describedby={errorField(error) === "confirm" ? "embedded-wallet-error" : undefined}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                placeholder="Repeat passphrase"
                autoComplete="new-password"
                minLength={MIN_PASSPHRASE_LENGTH}
                required
                className={inputClass}
              />
            </label>
          </div>
          {error ? <p id="embedded-wallet-error" role="alert" className="mt-3 text-[12.5px] text-gold">{error}</p> : null}
          <div className="mt-4 flex flex-wrap gap-3">
            <button type="button" onClick={() => { setError(null); setStep("backup"); }} className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px]">
              <ArrowLeft size={13} aria-hidden="true" /> Back
            </button>
            <button type="submit" disabled={busy} className="btn inline-flex items-center gap-2 text-[12px] disabled:opacity-50">
              {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <ShieldCheck size={13} aria-hidden="true" />} Save wallet
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (step === "restored") {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6">
        <p className="eyebrow">Restored</p>
        <h2 className="mt-3 flex items-center gap-2 text-[18px]"><Check size={18} aria-hidden="true" /> Wallet restored on this device</h2>
        <p className="mt-2 break-all font-mono text-[13px] text-paper">{address}</p>
        <p className="mt-3 max-w-[460px] text-[13px] leading-6 text-body">
          Unlock it above with the passphrase you just chose to see balances and send.
        </p>
      </div>
    );
  }

  if (step === "restore") {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6">
        <p className="eyebrow">Restore</p>
        <h2 className="mt-3 text-[18px]">Enter your seed phrase</h2>
        <form
          className="mt-4"
          onSubmit={(event) => { event.preventDefault(); void restore(); }}
        >
          <label className="grid max-w-[480px] gap-1 text-[12px] text-mute">
            Seed phrase (12 or 24 words)
            <textarea
              id="embedded-seed-phrase"
              aria-invalid={errorField(error) === "seed" || undefined}
              aria-describedby={errorField(error) === "seed" ? "embedded-wallet-error" : undefined}
              value={restorePhrase}
              onChange={(event) => setRestorePhrase(event.target.value)}
              rows={3}
              placeholder="twelve words separated by spaces"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              className={inputClass}
            />
          </label>
          <div className="mt-3 grid max-w-[360px] gap-2">
            <label className="grid gap-1 text-[12px] text-mute">
              New passphrase for this device
              <input
                id="embedded-passphrase"
                type="password"
                aria-invalid={errorField(error) === "passphrase" || undefined}
                aria-describedby={errorField(error) === "passphrase" ? "embedded-wallet-error" : undefined}
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
                placeholder={`New passphrase for this device (${MIN_PASSPHRASE_LENGTH}+ characters)`}
                autoComplete="new-password"
                minLength={MIN_PASSPHRASE_LENGTH}
                required
                className={inputClass}
              />
            </label>
            <label className="grid gap-1 text-[12px] text-mute">
              Repeat passphrase
              <input
                id="embedded-passphrase-confirm"
                type="password"
                aria-invalid={errorField(error) === "confirm" || undefined}
                aria-describedby={errorField(error) === "confirm" ? "embedded-wallet-error" : undefined}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                placeholder="Repeat passphrase"
                autoComplete="new-password"
                minLength={MIN_PASSPHRASE_LENGTH}
                required
                className={inputClass}
              />
            </label>
          </div>
          {error ? <p id="embedded-wallet-error" role="alert" className="mt-3 text-[12.5px] text-gold">{error}</p> : null}
          <div className="mt-4 flex flex-wrap gap-3">
            <button type="submit" disabled={busy} className="btn inline-flex items-center gap-2 text-[12px] disabled:opacity-50">
              {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <KeyRound size={13} aria-hidden="true" />} Restore wallet
            </button>
            <button type="button" onClick={() => { setError(null); setStep("intro"); }} className="btn btn-secondary inline-flex items-center gap-1.5 text-[12px]">
              <ArrowLeft size={13} aria-hidden="true" /> Back
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-line bg-surface p-6">
      <p className="eyebrow">Wallet ready</p>
      <h2 className="mt-3 flex items-center gap-2 text-[18px]"><Check size={18} aria-hidden="true" /> Your wallet address</h2>
      <p className="mt-2 break-all font-mono text-[13px] text-paper">{address}</p>
      <p className="mt-3 max-w-[460px] text-[13px] leading-6 text-body">
        This legacy device wallet is for recovery only — it is not connected to the marketplace, so it cannot
        mint or buy. Use your email wallet or a wallet app for that. Your seed phrase restores this wallet on
        any device; unlock it above with your passphrase to see balances, reveal the seed phrase, or withdraw.
      </p>
    </div>
  );
}
