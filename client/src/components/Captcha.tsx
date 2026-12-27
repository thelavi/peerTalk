import { useEffect, useRef } from "react";

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type Turnstile = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

export const captchaEnabled = () =>
  Boolean(import.meta.env.VITE_TURNSTILE_SITE_KEY);

/**
 * Cloudflare Turnstile. Renders nothing unless a site key is configured.
 * A token works once: change `key` to get a new one after a failed attempt.
 */
export const Captcha: React.FC<{ onToken: (token: string) => void }> = ({
  onToken,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;

  useEffect(() => {
    if (!siteKey) return;
    let widget: string | undefined;
    const render = () => {
      if (!ref.current || !window.turnstile || widget) return;
      widget = window.turnstile.render(ref.current, {
        sitekey: siteKey,
        callback: onToken,
        "expired-callback": () => onToken(""),
      });
    };

    let script = document.querySelector<HTMLScriptElement>(
      `script[src="${SCRIPT}"]`
    );
    if (!script) {
      script = document.createElement("script");
      script.src = SCRIPT;
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", render);
    render();

    return () => {
      script.removeEventListener("load", render);
      if (widget) window.turnstile?.remove(widget);
    };
  }, [siteKey, onToken]);

  return siteKey ? <div ref={ref} /> : null;
};
