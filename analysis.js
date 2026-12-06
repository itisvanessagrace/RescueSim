"use strict";

(function () {
  // 기본값은 설명용 중립값이며, 실제 의학 자료를 뜻하지 않습니다.
  const DEFAULT_PROBABILITY_PERCENT = Object.freeze({
    red: 50,
    yellow: 80,
    green: 95,
    black: 0,
    white: 50,
  });
  const probabilities = { red: 0.5, yellow: 0.8, green: 0.95, black: 0, white: 0.5 };
  const probabilityForm = document.getElementById("survival-probability-form");
  const probabilityStatus = document.getElementById("probability-status");
  const survivalTypes = [
    { key: "red", label: "Red" },
    { key: "yellow", label: "Yellow" },
    { key: "green", label: "Green" },
    { key: "black", label: "Black" },
    { key: "white", label: "White" },
  ];
  const editableProbabilityTypes = survivalTypes.filter((type) => type.key !== "black");
  const situationRadiusMeters = window.RescueSimSituations.radiusMeters;
  const situationAreaSquareMeters = Math.PI * situationRadiusMeters ** 2;

  function expectedSurvivors(counts) {
    return survivalTypes.reduce((sum, { key }) => sum + counts[key] * probabilities[key], 0);
  }

  function survivalRate(expected, total) {
    return total ? expected / total * 100 : null;
  }

  function formatSurvivalRate(percent) {
    return percent === null ? "계산 불가" : `${percent.toFixed(1)}%`;
  }

  // 한 Situation의 인원 비율, 면적, 밀집도와 가상 확률을 계산합니다.
  function calculateSituationMetrics(situation) {
    const total = survivalTypes.reduce((sum, type) => sum + situation.counts[type.key], 0);
    const expected = expectedSurvivors(situation.counts);
    const composition = {};
    const configuredProbabilities = {};
    survivalTypes.forEach(function (type) {
      composition[type.key] = total === 0 ? 0 : situation.counts[type.key] / total;
      configuredProbabilities[type.key] = probabilities[type.key];
    });

    return {
      id: situation.id,
      counts: situation.counts,
      total: total,
      expectedSurvivors: expected,
      averageSurvivalPercent: survivalRate(expected, total),
      composition: composition,
      areaSquareMeters: situationAreaSquareMeters,
      densityPerSquareMeter: total / situationAreaSquareMeters,
      densityPerThousandSquareMeters: (total / situationAreaSquareMeters) * 1000,
      probabilities: configuredProbabilities,
    };
  }

  // 현재 적용된 Situation·Station·로봇에서 전체 자원 통계를 만듭니다.
  function getSnapshot() {
    const situations = window.RescueSimSituations.getAll();
    const stationSummary = window.RescueSimStations.getSummary();
    const casualtyTotals = Object.fromEntries(
      survivalTypes.map((type) => [type.key, 0]),
    );
    situations.forEach(function (situation) {
      survivalTypes.forEach(function (type) {
        casualtyTotals[type.key] += situation.counts[type.key];
      });
    });

    const totalCasualties = survivalTypes.reduce(
      (sum, type) => sum + casualtyTotals[type.key],
      0,
    );
    const expected = expectedSurvivors(casualtyTotals);
    const confirmedCasualties =
      casualtyTotals.red + casualtyTotals.yellow + casualtyTotals.green + casualtyTotals.black;
    const unknownCasualties = casualtyTotals.white;
    const totalSituationArea = situations.length * situationAreaSquareMeters;
    const capacityRatio = totalCasualties === 0
      ? 0
      : (stationSummary.capacity / totalCasualties) * 100;

    return {
      situations: situations,
      situationCount: situations.length,
      casualtyTotals: casualtyTotals,
      totalCasualties: totalCasualties,
      expectedSurvivors: expected,
      averageSurvivalPercent: survivalRate(expected, totalCasualties),
      confirmedCasualties: confirmedCasualties,
      unknownCasualties: unknownCasualties,
      confirmedRate: totalCasualties === 0 ? null : confirmedCasualties / totalCasualties,
      unknownRate: totalCasualties === 0 ? null : unknownCasualties / totalCasualties,
      totalDensityPerSquareMeter: totalSituationArea === 0
        ? null
        : totalCasualties / totalSituationArea,
      totalDensityPerThousandSquareMeters: totalSituationArea === 0
        ? null
        : (totalCasualties / totalSituationArea) * 1000,
      stationCount: stationSummary.stationCount,
      robotCounts: stationSummary.robotCounts,
      totalRobots: stationSummary.totalRobots,
      capacity: stationSummary.capacity,
      capacityRatio: capacityRatio,
      capacitySurplus: Math.max(0, stationSummary.capacity - totalCasualties),
      capacityDeficit: Math.max(0, totalCasualties - stationSummary.capacity),
    };
  }

  // Situation 카드에 색상별 비율과 가상 확률을 함께 표시합니다.
  function updateSituationDetails(snapshot) {
    snapshot.situations.forEach(function (situation) {
      const card = document.querySelector(`[data-situation-id="${situation.id}"]`);
      if (!card) {
        return;
      }

      const metrics = calculateSituationMetrics(situation);
      const colorRows = survivalTypes.map(function (type) {
        return (
          `<span class="situation-stat-${type.key}">${type.label} ${metrics.counts[type.key].toLocaleString()}명 ` +
          `(${(metrics.composition[type.key] * 100).toFixed(1)}%)</span>`
        );
      }).join("");
      const probabilityRows = survivalTypes.map(function (type) {
        return (
          `<span class="situation-stat-${type.key}">${type.label} ${(metrics.probabilities[type.key] * 100).toFixed(1)}%</span>`
        );
      }).join("");

      card.querySelector(".situation-statistics").innerHTML =
        `<div class="situation-stat-row">${colorRows}</div>` +
        `<div class="situation-stat-total">전체 ${metrics.total.toLocaleString()}명</div>` +
        `<div>가상 기대 생존자 ${metrics.expectedSurvivors.toFixed(2)}명 · 평균 가상 생존확률 ${formatSurvivalRate(metrics.averageSurvivalPercent)}</div>` +
        `<div class="situation-stat-density">면적 ${metrics.areaSquareMeters.toFixed(2)}m² · ` +
        `${metrics.densityPerSquareMeter.toFixed(6)}명/m² · ` +
        `${metrics.densityPerThousandSquareMeters.toFixed(2)}명/1,000m²</div>` +
        `<div class="situation-stat-probability"><b>가상 생존확률</b>${probabilityRows}</div>`;
    });
  }

  // 상단 자원 패널에서 적용된 상황, 1회 용량, 부족 인원을 갱신합니다.
  function updateResourceSummary(snapshot) {
    document.getElementById("total-situations").textContent = snapshot.situationCount.toLocaleString();
    document.getElementById("capacity-total").textContent = snapshot.capacity.toLocaleString();
    document.getElementById("capacity-ratio").textContent = snapshot.totalCasualties
      ? `${snapshot.capacityRatio.toFixed(1)}%` : "계산 불가";
    document.getElementById("capacity-surplus").textContent = snapshot.capacitySurplus.toLocaleString();
    document.getElementById("current-expected-survivors").textContent = `${snapshot.expectedSurvivors.toFixed(2)}명`;
    document.getElementById("current-average-survival").textContent = formatSurvivalRate(snapshot.averageSurvivalPercent);
    document.getElementById("current-needs-total").textContent = snapshot.totalCasualties.toLocaleString();
    for (const [type, count] of Object.entries(snapshot.robotCounts)) {
      const seats = count * window.RescueSimRobots.types[type].capacity;
      document.getElementById(`nominal-type-${type.toLowerCase()}`).textContent =
        `대 · 수용 ${seats.toLocaleString()}명`;
    }
    document.getElementById("capacity-deficit").textContent = snapshot.capacityDeficit.toLocaleString();
  }

  function populateTable(body, rows, columns) {
    if (!rows.length) {
      const cell = document.createElement("td");
      cell.colSpan = columns;
      cell.textContent = "적용된 데이터가 없습니다.";
      const row = document.createElement("tr");
      row.append(cell);
      body.replaceChildren(row);
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const values of rows) {
      const row = document.createElement("tr");
      for (const value of values) {
        const cell = document.createElement("td");
        cell.append(value);
        row.append(cell);
      }
      fragment.append(row);
    }
    body.replaceChildren(fragment);
  }

  const situationTable = document.getElementById("current-situation-table");
  const stationTable = document.getElementById("current-station-table");
  const resultMapHeading = document.getElementById("results-map-heading");

  function renderCurrentTables(snapshot) {
    populateTable(situationTable, snapshot.situations.map(situation => {
      const metrics = calculateSituationMetrics(situation);
      const locate = document.createElement("button");
      locate.type = "button";
      locate.className = "button button-secondary";
      locate.dataset.situationLocate = situation.id;
      locate.textContent = `${situation.id} 지도 보기`;
      return [locate, String(metrics.total), ...survivalTypes.map(({ key }) =>
        `${metrics.counts[key]}명 (${(metrics.composition[key] * 100).toFixed(1)}%)`),
        metrics.expectedSurvivors.toFixed(2), formatSurvivalRate(metrics.averageSurvivalPercent),
        metrics.densityPerThousandSquareMeters.toFixed(2)];
    }), 10);
    populateTable(stationTable, window.RescueSimStations.getAll().map(station => [
      `${station.id} · ${station.name}`,
      ...["A", "B", "C"].map(type => String(station.counts[type])),
      String(station.totalRobots), String(station.capacity),
    ]), 6);
  }

  situationTable.addEventListener("click", function (event) {
    const button = event.target.closest("[data-situation-locate]");
    if (button && window.RescueSimSituations.focusOnMap(button.dataset.situationLocate)) {
      resultMapHeading.focus();
    }
  });

  // 계산 결과를 화면에 반영하고 그래프 모듈에 변경을 알립니다.
  function refresh() {
    const snapshot = getSnapshot();
    updateSituationDetails(snapshot);
    updateResourceSummary(snapshot);
    renderCurrentTables(snapshot);
    window.dispatchEvent(new Event("rescue-sim-analysis-updated"));
  }

  // Black은 0% 고정이며 나머지 네 가상 확률 입력을 검사합니다.
  function readProbabilityInputs() {
    const values = {};
    for (const type of editableProbabilityTypes) {
      const input = probabilityForm.elements.namedItem(type.key);
      const rawValue = input.value.trim();
      const value = Number(rawValue);
      if (rawValue === "" || !Number.isFinite(value) || value < 0 || value > 100) {
        return { error: `${type.label} 그룹 확률은 0~100% 사이의 숫자로 입력해 주세요.` };
      }
      values[type.key] = value;
    }
    return { values: values };
  }

  // 유효한 백분율을 0~1 값으로 변환해 Situation 통계와 그래프를 갱신합니다.
  function updateProbabilities() {
    const result = readProbabilityInputs();
    if (result.error) {
      probabilityStatus.textContent = result.error;
      probabilityStatus.dataset.state = "error";
      editableProbabilityTypes.forEach(function (type) {
        const input = probabilityForm.elements.namedItem(type.key);
        input.setAttribute("aria-invalid", input.value.trim() === "" ||
          !Number.isFinite(Number(input.value)) ||
          Number(input.value) < 0 ||
          Number(input.value) > 100 ? "true" : "false");
      });
      return;
    }

    editableProbabilityTypes.forEach(function (type) {
      probabilities[type.key] = result.values[type.key] / 100;
      probabilityForm.elements.namedItem(type.key).setAttribute("aria-invalid", "false");
    });
    probabilityStatus.textContent = "가상 확률을 적용했습니다. 내부 값은 0~1 범위입니다.";
    probabilityStatus.dataset.state = "success";
    refresh();
  }

  // 사용자가 확인한 경우 Situation, Station, 로봇과 확률을 기본 상태로 초기화합니다.
  function resetExperiment() {
    if (!window.confirm("모든 Situation, Station, 로봇과 가상 확률 설정을 초기화할까요?")) {
      return;
    }

    window.RescueSimSituations.clearAll();
    window.RescueSimStations.clearAll();
    editableProbabilityTypes.forEach(function (type) {
      const defaultPercent = DEFAULT_PROBABILITY_PERCENT[type.key];
      probabilities[type.key] = defaultPercent / 100;
      probabilityForm.elements.namedItem(type.key).value = String(defaultPercent);
      probabilityForm.elements.namedItem(type.key).setAttribute("aria-invalid", "false");
    });
    probabilityStatus.textContent = "기본 가상 확률을 적용했습니다. 내부 값은 0~1 범위입니다.";
    probabilityStatus.dataset.state = "";
    refresh();
    window.RescueSimMap.setStatus(
      "가상 실험 데이터를 초기화했습니다. 지도 중심과 분석 범위는 유지했습니다.",
      "success",
    );
  }

  // 그래프와 계산기에서 재사용할 읽기 전용 형태의 분석 API를 제공합니다.
  window.RescueSimAnalysis = {
    getSnapshot: getSnapshot,
    getProbabilities: function () {
      return Object.assign({}, probabilities);
    },
    setProbabilities: function (values) {
      for (const type of editableProbabilityTypes) {
        const value = values[type.key];
        if (!Number.isFinite(value) || value < 0 || value > 1) {
          return false;
        }
      }
      if (values.black !== 0) {
        return false;
      }
      editableProbabilityTypes.forEach(function (type) {
        probabilities[type.key] = values[type.key];
        probabilityForm.elements.namedItem(type.key).value =
          String(values[type.key] * 100);
        probabilityForm.elements.namedItem(type.key).setAttribute("aria-invalid", "false");
      });
      probabilityStatus.textContent = "시나리오의 가상 확률을 적용했습니다.";
      probabilityStatus.dataset.state = "success";
      refresh();
      return true;
    },
    calculateSituationMetrics: calculateSituationMetrics,
    formatSurvivalRate,
    refresh: refresh,
  };

  probabilityForm.addEventListener("input", updateProbabilities);
  window.addEventListener("rescue-sim-data-changed", refresh);
  document.getElementById("reset-analysis").addEventListener("click", resetExperiment);
  refresh();
})();
