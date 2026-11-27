import { useState, useEffect } from 'react';

export function useMouseParallax(sensitivity = 0.05) {
  const [mousePosition, setMousePosition] = useState({ x: 0, y: 0, normalizedX: 0, normalizedY: 0 });

  useEffect(() => {
    const handleMouseMove = (e) => {
      const { innerWidth, innerHeight } = window;
      const x = (e.clientX - innerWidth / 2) * sensitivity;
      const y = (e.clientY - innerHeight / 2) * sensitivity;
      const normalizedX = (e.clientX / innerWidth) * 2 - 1;
      const normalizedY = -(e.clientY / innerHeight) * 2 + 1;

      setMousePosition({ x, y, normalizedX, normalizedY });
    };

    window.addEventListener('mousemove', handleMouseMove);
    return () => window.removeEventListener('mousemove', handleMouseMove);
  }, [sensitivity]);

  return mousePosition;
}
