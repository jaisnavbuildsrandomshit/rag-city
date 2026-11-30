import * as THREE from 'three';

function make(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content) element.textContent = content;
  return element;
}

export function createMiniatureGlass(camera, stations) {
  const root = make('div', 'cityglass');
  const card = make('section', 'cityglass-card');
  const kicker = make('p', 'cityglass-kicker');
  const title = make('h1', 'cityglass-title');
  const copy = make('div', 'cityglass-copy');
  const meter = make('div', 'cityglass-meter');
  meter.setAttribute('aria-hidden', 'true');
  title.id = 'cityglass-title';
  card.setAttribute('aria-labelledby', title.id);
  card.append(kicker, title, meter, copy);
  const tags = stations.map(({ id, landmark }) => {
    const element = make('span', 'cityglass-landmark', landmark.label);
    element.setAttribute('aria-hidden', 'true');
    element.hidden = true;
    root.append(element);
    return { id, element, anchor: new THREE.Vector3(...landmark.position) };
  });
  root.append(card);
  const guideTag = make('span', 'cityglass-landmark cityglass-guide');
  guideTag.hidden = true;
  guideTag.setAttribute('aria-hidden', 'true');
  root.append(guideTag);
  document.body.append(root);
  const projected = new THREE.Vector3();
  const viewPoint = new THREE.Vector3();
  let activeStation;
  let aerial = false;
  let guide = false;

  function show(slide, stop, hasDiagram, chapterNumber) {
    const step = slide.steps?.[stop.step];
    guide = Boolean(stop.robot);
    guideTag.textContent = stop.robot?.tool ?? '';
    root.classList.toggle('cityglass-robot-tour', guide);
    card.classList.toggle('cityglass-credits', slide.n === 30);
    activeStation = stop.billboard;
    const slideLabel = `${String(chapterNumber).padStart(2, '0')} · ${slide.section}`;
    kicker.textContent = step ? `${slideLabel} · Step ${stop.step + 1} of ${slide.steps.length}` : slideLabel;
    title.textContent = step?.label ?? slide.title;
    card.classList.toggle('cityglass-wide', !hasDiagram && !guide);
    meter.hidden = !step;
    meter.replaceChildren(...(step ? slide.steps.map((_, i) =>
      make('span', i <= stop.step ? 'cityglass-meter-done' : '')) : []));
    if (slide.n === 30) {
      const list = make('ol', 'cityglass-sources');
      for (const line of slide.body) {
        const match = /^(.*?):\s*(https?:\/\/\S+)$/.exec(line);
        const item = make('li');
        if (match) {
          const link = make('a', '', match[1]);
          link.href = match[2];
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          item.append(link);
        } else item.textContent = line;
        list.append(item);
      }
      copy.replaceChildren(list);
    } else {
      const lines = step ? [step.caption] : slide.body;
      copy.replaceChildren(...lines.map((line) => make('p', '', line)));
    }
  }

  function setFlyover(enabled) {
    if (aerial === enabled) return;
    aerial = enabled;
    card.classList.toggle('cityglass-in-flight', enabled);
    card.inert = enabled;
  }

  function update(night = 0, robotPosition) {
    root.classList.toggle('cityglass-night', night > .47);
    guideTag.hidden = true;
    if (guide && robotPosition) {
      projected.copy(robotPosition);
      projected.y += 2.75;
      projected.project(camera);
      if (projected.x > .04 && projected.x < .86 && Math.abs(projected.y) < .84) {
        guideTag.hidden = false;
        guideTag.style.left = `${(projected.x + 1) * 50}%`;
        guideTag.style.top = `${(1 - projected.y) * 50}%`;
      }
    }
    for (const { id, element, anchor } of tags) {
      if (guide || (!aerial && id !== activeStation)) {
        element.hidden = true;
        continue;
      }
      viewPoint.copy(anchor).applyMatrix4(camera.matrixWorldInverse);
      projected.copy(anchor).project(camera);
      const x = (projected.x + 1) * 50;
      const y = (1 - projected.y) * 50;
      element.hidden = viewPoint.z > -3 || x < 9 || x > 91 || y < 6 || y > (aerial ? 86 : 26);
      if (!element.hidden) {
        element.style.left = `${x}%`;
        element.style.top = `${y}%`;
      }
    }
  }

  return { show, setFlyover, update, dispose: () => root.remove() };
}
