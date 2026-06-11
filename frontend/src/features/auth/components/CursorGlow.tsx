import { useEffect, useState } from "react";

/* ============================================================
   CursorGlow — 鼠标跟随辉光
   800px 径向渐变跟随光标，平滑过渡
   ============================================================ */

export default function CursorGlow() {
  const [pos, setPos] = useState({ x: -999, y: -999 });

  useEffect(() => {
    const handleMove = (e: MouseEvent) => {
      setPos({ x: e.clientX, y: e.clientY });
    };
    const handleLeave = () => setPos({ x: -999, y: -999 });
    window.addEventListener("mousemove", handleMove);
    document.addEventListener("mouseleave", handleLeave);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      document.removeEventListener("mouseleave", handleLeave);
    };
  }, []);

  return (
    <div
      className="auth-cursor-glow"
      style={{
        left: pos.x,
        top: pos.y,
        opacity: pos.x < 0 ? 0 : 1,
        transition: pos.x < 0 ? "opacity 0.4s ease" : "left 0.6s cubic-bezier(0.16, 1, 0.3, 1), top 0.6s cubic-bezier(0.16, 1, 0.3, 1)",
      }}
    />
  );
}
