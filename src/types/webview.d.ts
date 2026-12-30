export interface ElectronWebviewElement extends HTMLWebViewElement {
  src: string;
  partition: string;
  useragent?: string;
  preload?: string;
  allowpopups?: boolean;
  reload: () => void;
  goBack: () => void;
  goForward: () => void;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  getURL: () => string;
  loadURL: (url: string) => Promise<void>;
  executeJavaScript: <T = unknown>(code: string, userGesture?: boolean) => Promise<T>;
}
