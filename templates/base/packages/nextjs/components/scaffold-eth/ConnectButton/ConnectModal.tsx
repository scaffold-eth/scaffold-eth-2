import { useEffect, useRef } from "react";
import { warmUp } from "@cropskit/core/pairing";
import type { ConnectDialog, ConnectView } from "@cropskit/react";
import { QRCodeSVG } from "qrcode.react";
import { ArrowLeftIcon, CheckCircleIcon, WalletIcon } from "@heroicons/react/24/outline";
import { useCopyToClipboard } from "~~/hooks/scaffold-eth";

type PickerView = Extract<ConnectView, { name: "picker" }>;

const TITLES: Record<ConnectView["name"], string> = {
  picker: "Connect a Wallet",
  empty: "No wallet found",
  pending: "Waiting for approval",
  qr: "Scan with your phone",
  handoff: "Continue in your wallet",
  fallback: "Didn't open?",
  expired: "Code expired",
  error: "Couldn't connect",
  connected: "Connected",
};

const ROW_CLASS_NAME = "btn btn-lg w-full justify-start gap-3 px-3 text-left text-base font-medium";

const Icon = ({ icon }: { icon?: string }) => {
  if (!icon) return <WalletIcon className="h-8 w-8 p-1" />;
  // Most wallets provide their icon as a data URI, which nextJS Image doesn't optimize
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={icon.trim()} width={32} height={32} className="rounded-lg" alt="" />;
};

const WalletAppLinks = ({ view, dialog }: { view: PickerView; dialog: ConnectDialog }) => {
  if (view.links.length === 0) return null;

  // On a computer the links wait for this click, so that opening the modal doesn't contact WalletConnect
  if (view.linksStatus === "idle") {
    return (
      <button className={ROW_CLASS_NAME} type="button" onClick={() => dialog.setOpen(true)}>
        <Icon />
        Open a wallet app
      </button>
    );
  }

  if (view.linksStatus === "failed") {
    return (
      <button className="btn btn-outline w-full" type="button" onClick={dialog.retry}>
        Couldn&apos;t prepare wallet apps. Try again
      </button>
    );
  }

  // Real links that are ready before the tap, because Safari doesn't open apps from anything else
  return view.links.map(({ wallet, href }) => (
    <a
      key={wallet.id}
      className={`${ROW_CLASS_NAME} ${href ? "" : "btn-disabled"}`}
      href={href}
      onClick={() => dialog.follow(wallet.id)}
    >
      <Icon icon={wallet.icon} />
      {wallet.name}
    </a>
  ));
};

const Picker = ({ view, dialog }: { view: PickerView; dialog: ConnectDialog }) => (
  <>
    <WalletAppLinks view={view} dialog={dialog} />
    {view.groups
      .flatMap(({ wallets }) => wallets)
      .map(({ connector, isRecent }) => (
        <button
          key={connector.uid}
          className={ROW_CLASS_NAME}
          type="button"
          onPointerEnter={() => warmUp(connector)}
          onFocus={() => warmUp(connector)}
          onClick={() => dialog.choose(connector)}
        >
          <Icon icon={connector.icon} />
          {connector.name}
          {isRecent && <span className="badge badge-sm badge-primary ml-auto">Recent</span>}
        </button>
      ))}
  </>
);

const PairingCode = ({ uri }: { uri: string | undefined }) => {
  const { copyToClipboard, isCopiedToClipboard } = useCopyToClipboard();

  return (
    <>
      {uri ? (
        <QRCodeSVG value={uri} size={288} marginSize={2} className="rounded-lg" title="WalletConnect QR code" />
      ) : (
        <div className="skeleton h-72 w-72" />
      )}
      <button
        className="btn btn-ghost btn-sm"
        type="button"
        disabled={!uri}
        onClick={() => uri && copyToClipboard(uri)}
      >
        {isCopiedToClipboard ? "Copied!" : "Copy link"}
      </button>
    </>
  );
};

const ModalContent = ({ dialog }: { dialog: ConnectDialog }) => {
  const { view } = dialog;

  switch (view.name) {
    case "picker":
      return <Picker view={view} dialog={dialog} />;
    case "empty":
      return <p className="m-0">Install a wallet in this browser, or open this page in your wallet&apos;s browser.</p>;
    case "qr":
      return <PairingCode uri={view.uri} />;
    case "pending":
      return (
        <>
          <span className="loading loading-spinner loading-lg" />
          <p className="m-0">
            {view.delayed
              ? `Still waiting? Unlock ${view.connector.name} and check for a hidden prompt.`
              : `Confirm the connection in ${view.connector.name}.`}
          </p>
        </>
      );
    case "handoff":
    case "fallback": {
      const { wallet, href, installUrl } = view.link;
      return (
        <>
          <p className="m-0">
            {view.name === "handoff"
              ? `Approve the connection in ${wallet.name}, then come back to this page.`
              : `${wallet.name} may not be installed on this device.`}
          </p>
          <a className="btn btn-primary w-full" href={href} onClick={() => dialog.follow(wallet.id)}>
            Open {wallet.name} again
          </a>
          {view.name === "fallback" && installUrl && (
            <a className="btn btn-outline w-full" href={installUrl} target="_blank" rel="noopener noreferrer">
              Install {wallet.name}
            </a>
          )}
        </>
      );
    }
    case "expired":
    case "error":
      return (
        <>
          <p className="m-0" role="alert">
            {view.name === "expired" ? "Codes only last a few minutes." : view.error.message}
          </p>
          <button className="btn btn-primary w-full" type="button" onClick={dialog.retry}>
            {view.name === "expired" ? "Get a new code" : "Try again"}
          </button>
        </>
      );
    case "connected":
      return <CheckCircleIcon className="h-16 w-16 text-success" />;
  }
};

/**
 * Wallet selection modal. `useConnectDialog` decides what to show, this component only draws it.
 */
export const ConnectModal = ({ dialog }: { dialog: ConnectDialog }) => {
  const { isOpen, setOpen, view, back } = dialog;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const isPicker = view.name === "picker" || view.name === "empty";

  useEffect(() => {
    if (isOpen) dialogRef.current?.showModal();
    else dialogRef.current?.close();
  }, [isOpen]);

  return (
    <dialog
      ref={dialogRef}
      className="modal"
      aria-labelledby="connect-modal-title"
      // Also fires after `close()` above, when the wallet shows its own window and must not be cancelled
      onClose={() => isOpen && setOpen(false)}
    >
      <div className="modal-box max-w-sm">
        {!isPicker && view.name !== "connected" && (
          <button className="btn btn-ghost btn-sm absolute left-3 top-3" type="button" aria-label="Back" onClick={back}>
            <ArrowLeftIcon className="h-4 w-4" />
          </button>
        )}
        <form method="dialog">
          <button className="btn btn-ghost btn-sm absolute right-3 top-3" aria-label="Close">
            ✕
          </button>
        </form>
        <h3 id="connect-modal-title" className="mb-4 text-center text-xl font-bold">
          {TITLES[view.name]}
        </h3>
        <div className="flex flex-col items-center gap-3 text-center">
          <ModalContent dialog={dialog} />
        </div>
        {isPicker && (
          <p className="mb-0 mt-4 text-center text-sm">
            Don&apos;t have a wallet?{" "}
            <a
              className="link"
              href="https://ethereum.org/wallets/find-wallet/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Get one
            </a>
          </p>
        )}
      </div>
      <form method="dialog" className="modal-backdrop">
        <button aria-label="Close">close</button>
      </form>
    </dialog>
  );
};
