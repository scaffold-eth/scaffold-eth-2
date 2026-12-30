import { useRef } from "react";
import { exportDevPrivateKey } from "@cropskit/dev";
import { ShieldExclamationIcon } from "@heroicons/react/24/outline";
import { useCopyToClipboard } from "~~/hooks/scaffold-eth";
import { BURNER_KEY_OPTIONS } from "~~/services/web3/wagmiConnectors";
import { getParsedError, notification } from "~~/utils/scaffold-eth";

export const RevealBurnerPKModal = () => {
  const { copyToClipboard, isCopiedToClipboard } = useCopyToClipboard();
  const modalCheckboxRef = useRef<HTMLInputElement>(null);

  const handleCopyPK = async () => {
    try {
      await copyToClipboard(exportDevPrivateKey(BURNER_KEY_OPTIONS));
      notification.success("Burner wallet private key copied to clipboard");
    } catch (e) {
      const parsedError = getParsedError(e);
      notification.error(parsedError);
      if (modalCheckboxRef.current) modalCheckboxRef.current.checked = false;
    }
  };

  return (
    <>
      <input type="checkbox" id="reveal-burner-pk-modal" className="modal-toggle" ref={modalCheckboxRef} />
      <label htmlFor="reveal-burner-pk-modal" className="modal cursor-pointer">
        <label className="modal-box relative">
          {/* dummy input to capture event onclick on modal box */}
          <input className="h-0 w-0 absolute top-0 left-0" />
          <label htmlFor="reveal-burner-pk-modal" className="btn btn-ghost btn-sm absolute right-3 top-3">
            ✕
          </label>
          <div>
            <p className="text-lg font-semibold m-0 p-0">Copy Burner Wallet Private Key</p>
            <div role="alert" className="alert alert-warning mt-4">
              <ShieldExclamationIcon className="h-6 w-6" />
              <span className="font-semibold">
                Burner wallets are intended for local development only and are not safe for storing real funds.
              </span>
            </div>
            <p>
              Your Private Key provides <strong>full access</strong> to your entire wallet and funds. This is currently
              stored <strong>temporarily</strong> in your browser.
            </p>
            <button className="btn btn-outline btn-error" onClick={handleCopyPK} disabled={isCopiedToClipboard}>
              Copy Private Key To Clipboard
            </button>
          </div>
        </label>
      </label>
    </>
  );
};
