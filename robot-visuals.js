"use strict";

(function () {
  const typeNames = {
    A: "a",
    B: "b",
    C: "c",
  };
  const rootStyle = getComputedStyle(document.documentElement);
  const visuals = {};

  Object.keys(typeNames).forEach(function (type) {
    const name = typeNames[type];
    const color = rootStyle.getPropertyValue(`--robot-type-${name}-color`).trim();
    const size = Number.parseFloat(
      rootStyle.getPropertyValue(`--robot-type-${name}-size`),
    );
    if (!color || !Number.isFinite(size) || size <= 0) {
      throw new Error(`Type ${type} 시각 설정을 읽지 못했습니다.`);
    }
    visuals[type] = Object.freeze({ color: color, size: size });
  });

  function get(type) {
    return visuals[type] || visuals.A;
  }

  function createSvg(type, options) {
    const visual = get(type);
    const settings = options || {};
    const stroke = settings.strokeColor || "#0b1014";
    const dash = settings.dashed ? ' stroke-dasharray="3 2"' : "";
    const opacity = Number.isFinite(settings.opacity)
      ? Math.max(0, Math.min(1, settings.opacity))
      : 1;
    return `<svg class="robot-triangle-svg" width="${visual.size}" height="${visual.size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">` +
      `<polygon points="21,12 3,2 3,22" fill="${visual.color}" stroke="${stroke}" ` +
      `stroke-width="1.5" stroke-linejoin="round" opacity="${opacity}"${dash}></polygon></svg>`;
  }

  const markerTypes = ["A", "B", "C"];

  function createPositionGroups(layer, { pane, kind, title, describe, trackMovement = false }) {
    const groups = new Map();
    const groupById = new Map();
    const visibility = { A: true, B: true, C: true };
    let showIds = true;

    function coordinateKey(robot) {
      return `${robot.latitude},${robot.longitude}`;
    }

    function popupContent(group) {
      const popup = document.createElement("div");
      popup.className = "robot-map-popup";
      const heading = document.createElement("strong");
      const count = group.visible.length;
      const total = group.robots.length;
      heading.textContent = count === total
        ? `${title} · ${total}대`
        : `${title} · ${total}대 중 ${count}대 표시`;
      const breakdown = document.createElement("p");
      breakdown.textContent = markerTypes.filter((type) => group.counts[type] > 0)
        .map((type) => `Type ${type} ${group.counts[type]}대`).join(" · ");
      const list = document.createElement("ul");
      const selected = group.selectedId;
      list.setAttribute("aria-label", "이 위치의 로봇");
      for (const robot of group.visible) {
        const item = document.createElement("li");
        const name = document.createElement("b");
        name.textContent = `${robot.id} · Type ${robot.type}`;
        const details = document.createElement("span");
        details.textContent = describe(robot);
        item.append(name, details);
        if (robot.id === selected) {
          item.className = "is-selected";
          list.prepend(item);
        } else {
          list.append(item);
        }
      }
      popup.append(heading, breakdown);
      if (kind === "station") {
        const location = document.createElement("p");
        const { latitude, longitude } = group.visible[0];
        location.textContent = `등록 좌표 ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
        popup.append(location);
      }
      popup.append(list);
      return popup;
    }

    function createIcon(group) {
      const content = document.createElement("span");
      const count = group.visible.length;
      const phase = kind === "initial" ? "시작" : kind === "final" ? "종료" : "";
      content.className = "robot-map-marker-content";
      if (count > 1) {
        content.classList.add("is-grouped");
        const label = document.createElement("b");
        label.textContent = phase ? `${phase} ${count}대` : `${count}대`;
        content.append(label);
      }
      for (const type of markerTypes) {
        if (!group.counts[type]) {
          continue;
        }
        const typeIcon = document.createElement("span");
        typeIcon.className = "robot-map-marker-type";
        typeIcon.innerHTML = createSvg(type, {
          strokeColor: kind === "initial" ? "#f5f8f8" : "#0b1014",
          dashed: kind === "initial",
        });
        const label = document.createElement("span");
        label.className = "robot-map-type-label";
        label.textContent = count > 1 ? `${type} ${group.counts[type]}` : type;
        typeIcon.append(label);
        content.append(typeIcon);
      }
      return L.divIcon({
        className: `robot-triangle-icon robot-position-marker robot-position-marker-${kind}`,
        html: content,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
    }

    function updateTooltip(group) {
      const marker = group.marker;
      marker.unbindTooltip();
      if (!showIds || group.visible.length === 0) {
        return;
      }
      const text = document.createElement("span");
      const [first, second] = group.visible;
      text.textContent = second ? `${first.id} 외 ${group.visible.length - 1}대` : first.id;
      marker.bindTooltip(text, {
        permanent: true,
        direction: kind === "initial" ? "left" : kind === "final" ? "right" : "top",
        offset: kind === "station" ? [0, -40] : [0, 12],
        className: "map-id-tooltip robot-id-tooltip",
      });
    }

    function labelMarker(group) {
      const element = group.marker.getElement();
      if (element) {
        element.setAttribute("aria-label", `${title} · ${group.visible.length}대 · 목록 열기`);
      }
    }

    function refreshGroup(group) {
      group.visible = group.robots.filter((robot) => visibility[robot.type]);
      group.counts = { A: 0, B: 0, C: 0 };
      for (const robot of group.visible) {
        group.counts[robot.type] += 1;
      }
      const signature = JSON.stringify(group.visible.map((robot) => [robot.id, robot.type]));
      if (group.iconSignature === signature) {
        if (group.marker?.isPopupOpen()) {
          group.marker.setPopupContent(() => popupContent(group));
        }
        return;
      }
      group.iconSignature = signature;
      if (group.visible.length === 0) {
        if (group.marker) {
          layer.removeLayer(group.marker);
        }
        return;
      }
      const icon = createIcon(group);
      if (!group.marker) {
        const robot = group.visible[0];
        group.marker = L.marker([robot.latitude, robot.longitude], { pane, icon });
        group.marker.on("add", () => labelMarker(group));
        group.marker.bindPopup(() => popupContent(group), { maxWidth: 280, autoPan: !trackMovement });
        group.marker.on("popupclose", () => { group.selectedId = null; });
      } else {
        group.marker.setIcon(icon);
        if (group.marker.isPopupOpen()) {
          group.marker.setPopupContent(() => popupContent(group));
        }
      }
      updateTooltip(group);
      layer.addLayer(group.marker);
      labelMarker(group);
    }

    function replace(robots) {
      const byCoordinate = new Map();
      groupById.clear();
      for (const robot of robots) {
        const key = coordinateKey(robot);
        if (!byCoordinate.has(key)) {
          byCoordinate.set(key, []);
        }
        byCoordinate.get(key).push(robot);
      }
      const nextGroups = trackMovement
        ? new Map(Array.from(byCoordinate.values(), (members) => [members[0].id, members]))
        : byCoordinate;
      for (const [key, group] of groups) {
        if (!nextGroups.has(key)) {
          if (group.marker) {
            layer.removeLayer(group.marker);
          }
          groups.delete(key);
        }
      }
      for (const [key, members] of nextGroups) {
        const group = groups.get(key) || {};
        if (trackMovement && group.marker) {
          const { latitude, longitude } = members[0];
          const current = group.marker.getLatLng();
          if (current.lat !== latitude || current.lng !== longitude) {
            group.marker.setLatLng([latitude, longitude]);
          }
        }
        group.robots = members;
        groups.set(key, group);
        members.forEach((robot) => groupById.set(robot.id, group));
        refreshGroup(group);
      }
    }

    return {
      replace,
      setTypeVisibility(type, visible) {
        if (!Object.hasOwn(visibility, type)) {
          return false;
        }
        if (visibility[type] !== Boolean(visible)) {
          visibility[type] = Boolean(visible);
          groups.forEach((group) => {
            if (group.robots.some((robot) => robot.type === type)) {
              refreshGroup(group);
            }
          });
        }
        return true;
      },
      setIdVisibility(visible) {
        if (showIds !== Boolean(visible)) {
          showIds = Boolean(visible);
          groups.forEach((group) => {
            if (group.marker) {
              updateTooltip(group);
            }
          });
        }
      },
      openRobot(id) {
        const group = groupById.get(id);
        if (!group?.marker || !group.visible.some((robot) => robot.id === id)) {
          return;
        }
        group.selectedId = id;
        group.marker.setPopupContent(() => popupContent(group));
        group.marker.openPopup();
      },
    };
  }

  function drawTriangle(context, x, y, heading, type) {
    const visual = get(type);
    const radius = visual.size / 2;
    context.save();
    context.translate(x, y);
    context.rotate(heading);
    context.beginPath();
    context.moveTo(radius, 0);
    context.lineTo(-radius, -radius * 0.78);
    context.lineTo(-radius, radius * 0.78);
    context.closePath();
    context.fillStyle = visual.color;
    context.strokeStyle = "#0b1014";
    context.lineWidth = 1;
    context.shadowColor = visual.color;
    context.shadowBlur = Math.max(2, radius * 0.6);
    context.fill();
    context.stroke();
    context.restore();
  }

  window.RescueSimRobotVisuals = Object.freeze({
    get: get,
    createSvg: createSvg,
    drawTriangle: drawTriangle,
    createPositionGroups: createPositionGroups,
  });
})();
