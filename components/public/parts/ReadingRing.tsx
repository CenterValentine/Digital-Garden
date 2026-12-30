"use client";

/** Thinketh: a ring around the tree that fills as the page is read. */
import { useEffect, useRef } from "react";
import Image from "next/image";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";

export function ReadingRing() {
  const fill = useRef<SVGCircleElement>(null);
  useEffect(() => {
    const update = () => {
      const room = document.documentElement.scrollHeight - window.innerHeight;
      const read = room > 0 ? Math.min(1, window.scrollY / room) : 1;
      if (fill.current) fill.current.style.strokeDashoffset = String(1 - read);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return (
    <div className="pub-readring" aria-hidden>
      <svg viewBox="0 0 58 58">
        <circle className="pub-readring-track" cx="29" cy="29" r="26" />
        <circle ref={fill} cx="29" cy="29" r="26" pathLength="1" strokeDasharray="1" strokeDashoffset="1" />
      </svg>
      <Image src={tree} alt="" width={34} height={34} />
    </div>
  );
}
