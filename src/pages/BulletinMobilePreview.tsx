// 주보 편집 창의 휴대폰 주보 미리보기: 휴대폰 폭 그대로 보여 주고, 내용 높이만큼 늘려 상자 안에서 위아래로 넘겨 본다.
// 칸을 누르면(주보 화면의 editScript 가 알려 줌) 편집 창이 그 자리에서 글 상자를 연다 (overlay)
import { useEffect, useRef, useState } from 'react';

export const MOBILE_W = 390;   // 흔한 휴대폰 화면 폭(px)

export default function MobilePreview({ src, onMessage, overlay }: { src: string; onMessage?: (m: any) => void; overlay?: (k: number, w: number, h: number) => React.ReactNode }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const msgRef = useRef(onMessage);
  msgRef.current = onMessage;
  const [h, setH] = useState(800);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return;
      if (e.data?.type === 'bulletin-fit') return;   // 휴대폰 주보는 종이 분량을 재지 않는다
      msgRef.current?.(e.data);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  // 같은 프로그램 안의 화면이라 내용 높이를 직접 잰다 (사진이 늦게 뜨면 한 번 더)
  const measure = () => { try { const d = frame.current?.contentDocument; if (d) setH(Math.max(400, d.documentElement.scrollHeight)); } catch { /* 무시 */ } };
  const onLoad = () => { measure(); setTimeout(measure, 600); };
  return (
    <div className="bul-preview bul-mobile" style={{ width: MOBILE_W + 2 }}>
      <div style={{ position: 'relative', height: h }}>
        <iframe ref={frame} title="주보 미리보기" src={src} onLoad={onLoad} style={{ width: MOBILE_W, height: h }} />
        {overlay?.(1, MOBILE_W, h)}
      </div>
    </div>
  );
}
