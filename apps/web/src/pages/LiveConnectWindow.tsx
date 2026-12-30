import { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { RemoteDesktop } from './Rmm';

/**
 * Standalone Live Connect window. Opened from the RMM page via
 * `window.open('/live-connect/:pcId', 'rmm-live-<id>', 'popup,width=1400,height=900')`
 * so the remote desktop pops out into its own window, letting the IT tech
 * keep the main app tab open on another monitor. Closing the window ends
 * the session.
 *
 * No admin Layout wraps this route - it's edge-to-edge canvas.
 */
export function LiveConnectWindow() {
  const { pcId = '' } = useParams<{ pcId: string }>();

  useEffect(() => {
    document.title = 'Live Connect — ITAMLS RMM';
  }, []);

  // When onClose is called (close button in RemoteDesktop header), just close
  // the pop-out window. If this route was somehow navigated to in a normal
  // tab (deep link) window.close() will no-op silently - that's fine, user
  // just has to close the tab themselves.
  return (
    <RemoteDesktop
      agentPcId={pcId}
      onClose={() => { try { window.close(); } catch { /* ignore */ } }}
    />
  );
}
