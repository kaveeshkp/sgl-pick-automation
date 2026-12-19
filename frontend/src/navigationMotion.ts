import {useLayoutEffect, useRef, type PointerEvent} from 'react';

export function trackReflection(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== 'mouse' || !matchMedia('(min-width:801px) and (prefers-reduced-motion:no-preference)').matches) return;
  const button = (event.target as Element).closest('button');
  if (!button) return;
  const box = button.getBoundingClientRect();
  button.style.setProperty('--reflection-x', ((event.clientX-box.left)/box.width*100)+'%');
  button.style.setProperty('--reflection-y', ((event.clientY-box.top)/box.height*100)+'%');
}

export function useNavigationMotion(page: string) {
  const sidebar = useRef<HTMLElement>(null);
  const content = useRef<HTMLElement>(null);
  const previous = useRef(page);
  useLayoutEffect(() => {
    const rail = sidebar.current;
    const active = rail?.querySelector<HTMLElement>('button[aria-current="page"]');
    const marker = rail?.querySelector<HTMLElement>('.nav-marker');
    if (!rail || !active || !marker) return;
    const place = () => {
      if (!active.offsetHeight) return;
      // Use layout coordinates so desktop zoom and hover transforms don't move the marker.
      let top = 0, left = 0;
      for (let el: HTMLElement | null = active; el && el !== rail; el = el.offsetParent as HTMLElement | null) {
        top += el.offsetTop;
        left += el.offsetLeft;
      }
      marker.style.transform = 'translate('+left+'px,'+(top+active.offsetHeight/2)+'px)';
      marker.hidden = false;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(rail);
    observer.observe(active);
    document.fonts.addEventListener('loadingdone', place);
    const changed = previous.current !== page;
    previous.current = page;
    const animation = changed && matchMedia('(min-width:801px) and (prefers-reduced-motion:no-preference)').matches
      ? content.current?.animate([{opacity:.8,translate:'0 5px'},{opacity:1,translate:'0 0'}],
          {duration:210,easing:'ease-out',id:'workspace-entry'})
      : undefined;
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', place);
      animation?.cancel();
    };
  }, [page]);
  return {sidebar, content};
}
