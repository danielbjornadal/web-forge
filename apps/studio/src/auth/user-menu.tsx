import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/endpoints";
import { dropChromeStores } from "../editor/chrome-store";
import { type Lang, useI18n } from "../i18n";
import { Button } from "../ui/button";
import { cx } from "../ui/cx";
import { Dialog } from "../ui/dialog";
import { useMe } from "./session";
import { saveBeforeSignOut } from "./sign-out";

/**
 * The signed-in person's menu: language and sign-out. `placement` says where the menu opens
 * from the button; `withName` shows the person's name beside the avatar.
 */
export function UserMenu({
  placement = "down",
  withName = false,
}: {
  placement?: "down" | "up";
  withName?: boolean;
}) {
  const { t, lang, setLang } = useI18n();
  const me = useMe();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    // Captured and stopped, so Escape closes only this menu and not a drawer it sits in.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const user = me.data?.user;
  const initials = (user?.name || user?.email || "?")
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const leave = async () => {
    await api.logout().catch(() => undefined);
    dropChromeStores();
    queryClient.clear();
    window.location.assign("/sign-in");
  };
  const signOut = async () => {
    setSigningOut(true);
    const saved = await saveBeforeSignOut().catch(() => false);
    if (saved) return leave();
    setSigningOut(false);
    setOpen(false);
    setUnsaved(true);
  };

  const avatar = (
    <span
      aria-hidden="true"
      className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand text-sm font-semibold text-white"
    >
      {user?.avatarUrl ? (
        <img
          src={user.avatarUrl}
          alt=""
          className="size-full object-cover"
          referrerPolicy="no-referrer"
        />
      ) : (
        initials
      )}
    </span>
  );

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={withName ? undefined : t.user.menu}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          "flex items-center",
          withName ? "w-full gap-2 rounded-md p-1 text-left hover:bg-canvas" : "rounded-full",
        )}
      >
        {avatar}
        {withName && (
          <span className="min-w-0 truncate text-sm font-medium">
            <span className="sr-only">{t.user.menu}: </span>
            {user?.name || user?.email}
          </span>
        )}
      </button>
      {open && (
        <div
          role="menu"
          className={cx(
            "absolute z-40 w-64 rounded-xl border border-line bg-white p-2 shadow-lg",
            placement === "up" ? "bottom-full left-0 mb-2" : "top-11 right-0",
          )}
        >
          {user && (
            <div className="border-b border-line px-2 pb-2">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-ink-soft">{user.email}</p>
            </div>
          )}
          <div className="px-2 py-2">
            <p className="mb-1 text-xs text-ink-soft">{t.user.language}</p>
            <div className="flex gap-1">
              {(["nb", "en"] as Lang[]).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="menuitemradio"
                  aria-checked={lang === option}
                  onClick={() => setLang(option)}
                  className={cx(
                    "flex-1 rounded-md px-2 py-1 text-sm",
                    lang === option ? "bg-brand-soft font-medium text-brand" : "hover:bg-canvas",
                  )}
                >
                  {option === "nb" ? "Norsk" : "English"}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={signOut}
            disabled={signingOut}
            className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-canvas disabled:opacity-60"
          >
            {signingOut ? t.user.signingOut : t.user.signOut}
          </button>
        </div>
      )}
      <Dialog
        open={unsaved}
        onClose={() => setUnsaved(false)}
        title={t.user.unsavedTitle}
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={() => setUnsaved(false)}>{t.common.cancel}</Button>
            <Button variant="danger" onClick={() => void leave()}>
              {t.user.signOutAnyway}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t.user.unsavedText}</p>
      </Dialog>
    </div>
  );
}
