import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import '../styles/about.css';

const mark = './mark.svg';

declare const __S2V_INFO__: {
  version: string;
  license: string;
  notices: { name: string; version?: string; license: string; source: string; text: string }[];
};

function Credits() {
  const { license, notices } = __S2V_INFO__;
  return (
    <div className="about-notices">
      <p>本地滚动曲谱与伴奏制作工具 · © 2026 sricottlyu</p>
      <details>
        <summary>Score2Video 项目许可</summary>
        <pre>{license}</pre>
      </details>
      <h3>第三方组件与致谢</h3>
      <p>谱面由 alphaTab 排版。安装目录中的 resources/licenses 提供修改过的排谱源码和编码器构建说明。
        Chromium 的完整声明见程序目录下的 LICENSES.chromium.html。</p>
      {notices.map(item => (
        <details key={item.name + item.version}>
          <summary>{item.name} <span>{item.version}</span><b>{item.license}</b></summary>
          <p>{item.source}</p>
          <pre>{item.text}</pre>
        </details>
      ))}
    </div>
  );
}

export function AboutButton() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="about-open" title="关于与第三方许可" aria-label="关于 Score2Video"
        onClick={() => { setOpen(true); dialog.current?.showModal(); }}>
        <img src={mark} alt="" width={24} height={24} />
        <strong>Score2Video</strong>
      </button>
      <dialog ref={dialog} className="about-dialog" aria-labelledby="about-title" onClose={() => setOpen(false)}>
        <header>
          <img src={mark} alt="" width={40} height={40} />
          <h2 id="about-title">Score2Video <small>v{__S2V_INFO__.version}</small></h2>
          <button type="button" className="icon-btn" aria-label="关闭关于窗口" onClick={() => dialog.current?.close()}>
            <X size={18} />
          </button>
        </header>
        {open && <Credits />}
      </dialog>
    </>
  );
}
