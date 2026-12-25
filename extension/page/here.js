/* On RebetikoSyntax: says that the extension is installed, so the site stops offering it. Reads nothing. */
document.documentElement.dataset.syntaxExtension = chrome.runtime.getManifest().version;
