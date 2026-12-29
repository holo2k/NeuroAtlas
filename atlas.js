(() => {
  const {models, glossary} = window.atlasContent;
  const $ = (selector) => document.querySelector(selector);
  const input = $("#q");
  const results = $("#results");
  const rail = $("#rail");
  const poster = $("#poster");
  const dialog = $("#guide");
  const viewer = $("#viewer");
  const structureSelect = $("#structure-select");
  const structureOutline = $("#structure-outline");
  const structurePlaceholder = structureSelect.options[0];
  const launch = $("#launch-panel");
  const launchMessage = $("#load");
  const startButton = $("#start-3d");
  const expandButton = $("#expand-viewer");
  const collapseButton = $("#collapse-viewer");
  const panButton = $("#pan-camera");
  const lightRendering = $("#light-rendering");
  const naturalColors = $("#natural-colors");
  const touchLayout = matchMedia("(max-width: 700px), (pointer: coarse)");
  const params = new URLSearchParams(window.location.search);
  const retryModel = params.get("model");
  const background = [...document.querySelectorAll(".top,.catalog,.model-heading,.workspace-links,.details,.footer")];
  const escape = (value) => String(value).replace(/[&<>"']/g, char => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[char]);
  const normalize = (text) => text.toLowerCase().replaceAll("ё", "е").trim();
  const searchIndex = [
    ...Object.entries(models).map(([id, m]) => ({id, model:true, name:m.name, latin:m.latin})),
    ...Object.entries(glossary).map(([id, g]) => ({id, model:false, name:g[0], latin:g[1]}))
  ].map(item => ({...item, key: normalize(item.name), latinKey: normalize(item.latin)}));
  let activeModel = retryModel !== null && Object.hasOwn(models, retryModel) ? Number(retryModel) : 7;
  let activeChoice = -1;
  let choices = [];
  let engine;
  let pending;
  let showFull = false;
  let loadState = "idle";
  let labelsManuallySet = false;
  let extraStructureOption;

  function selectStructure(id) {
    const name = glossary[id]?.[0];
    const value = name ? String(id) : "";
    if (extraStructureOption && extraStructureOption.value !== value) {
      extraStructureOption.remove();
      extraStructureOption = undefined;
    }
    structureSelect.value = value;
    if (name && structureSelect.selectedIndex === -1) {
      // A structure selected on the model or through search may be outside the usual choices.
      extraStructureOption = new Option(name, value);
      structureSelect.add(extraStructureOption);
      structureSelect.value = value;
    }
  }

  function structureCard(id) {
    const item = glossary[id];
    if (!item) return;
    $("#info-card").hidden = false;
    $("#info").innerHTML = '<section class="one"><h2>' + escape(item[0]) + '</h2><p class="la">' +
      escape(item[1]) + '</p><p>' + escape(item[2]) + '</p></section>';
  }

  function showStructureOptions(model) {
    const group = document.createElement("optgroup");
    group.label = model.name;
    group.append(...model.items.map(id => new Option(glossary[id][0], id)));
    structureSelect.replaceChildren(structurePlaceholder, group);
    extraStructureOption = undefined;
    structureSelect.value = "";
  }

  function showModel(id) {
    const m = models[id];
    if (!m) return;
    if (poster.dataset.model !== String(id)) {
      poster.dataset.model = id;
      const preview = "previews/" + id + ".webp";
      if (poster.getAttribute("src") !== preview) poster.src = preview;
      $("#model-title").textContent = m.name;
      $("#viewer-title").textContent = m.name;
      $("#category").textContent = m.category;
      $("#latin").textContent = m.latin;
      $("#summary").textContent = m.summary;
      $("#reading").textContent = m.pages;
      for (const button of rail.querySelectorAll("button")) {
        button.setAttribute("aria-pressed", button.dataset.d === String(id));
      }
    }
    $("#mobile-model").value = id;
    activeModel = id;
  }

  function showState(state, markup) {
    // Following a structure can change the 3D view. Keep the current list available.
    if (state.d !== activeModel && !state.sel) showStructureOptions(models[state.d]);
    showModel(state.d);
    $("#info-card").hidden = !state.sel && !showFull;
    if (!$("#info-card").hidden) $("#info").innerHTML = markup;
    selectStructure(state.sel?.startsWith("i") ? state.sel.slice(1) : "");
  }

  function choose(entry) {
    showFull = false;
    if (entry.model) {
      const id = Number(entry.id);
      showModel(id);
      showStructureOptions(models[id]);
      $("#info-card").hidden = true;
      engine?.open(id);
    } else {
      selectStructure(entry.id);
      structureCard(entry.id);
      if (engine) {
        try {
          engine.find(Number(entry.id));
        } catch (error) {
          console.warn("Переход к структуре", error);
          structureCard(entry.id);
        }
      }
    }
    if (!engine) pending = entry;
  }

  function closeSearch() {
    results.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    activeChoice = -1;
  }

  function setChoice(index) {
    activeChoice = index;
    [...results.querySelectorAll("button")].forEach((option, i) => {
      option.setAttribute("aria-selected", i === index);
    });
    input.setAttribute("aria-activedescendant", "result-" + index);
    $("#result-" + index)?.scrollIntoView({block:"nearest"});
  }

  function updateSearch() {
    const query = normalize(input.value);
    input.closest(".search").classList.toggle("has-query", query.length > 0);
    if (!query) {
      closeSearch();
      return;
    }
    const match = item => {
      if (item.key === query || item.latinKey === query) return 0;
      if (item.key.startsWith(query) || item.latinKey.startsWith(query)) return 1;
      if (item.key.includes(query) || item.latinKey.includes(query)) return 2;
      if (query.split(/\s+/).every(word => item.key.includes(word))) return 3;
      return 4;
    };
    choices = searchIndex.map(item => [match(item),item]).filter(([rank]) => rank < 4)
      .sort((a,b) => a[0]-b[0]).slice(0,8).map(([,item]) => item);
    activeChoice = -1;
    input.removeAttribute("aria-activedescendant");
    results.innerHTML = choices.length ? choices.map((item, index) =>
      '<button role="option" tabindex="-1" aria-selected="false" id="result-' + index +
      '" data-index="' + index + '"><strong>' + escape(item.name) + '</strong><small>' +
      escape(item.model ? "Модель · " + item.latin : item.latin) + '</small></button>').join("") :
      '<p class="empty">Ничего не найдено</p>';
    results.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function useChoice(index) {
    const entry = choices[index];
    if (!entry) return;
    choose(entry);
    input.value = "";
    input.closest(".search").classList.remove("has-query");
    closeSearch();
    if (touchLayout.matches) input.blur();
  }

  input.addEventListener("input", updateSearch);
  input.addEventListener("focus", updateSearch);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeSearch();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (results.hidden) updateSearch();
      if (!choices.length || results.hidden) return;
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const next = activeChoice < 0 && direction < 0 ? choices.length - 1 :
        (activeChoice + direction + choices.length) % choices.length;
      setChoice(next);
    } else if (event.key === "Enter" && !results.hidden) {
      event.preventDefault();
      useChoice(Math.max(0,activeChoice));
    }
  });
  results.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse") event.preventDefault();
  });
  results.addEventListener("click", (event) => {
    const option = event.target.closest("[data-index]");
    if (option) useChoice(Number(option.dataset.index));
  });
  document.addEventListener("focusin", (event) => {
    if (!event.target.closest(".search")) closeSearch();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".search")) closeSearch();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !dialog.open &&
        !event.target.matches("input,textarea,[contenteditable=true]")) {
      event.preventDefault();
      input.focus();
    }
  });
  $("#mobile-model").addEventListener("change", (event) => choose({id:event.target.value, model:true}));
  rail.addEventListener("click", (event) => {
    const button = event.target.closest("[data-d]");
    if (button) choose({id:button.dataset.d, model:true});
  });
  structureSelect.addEventListener("change", () => {
    choose({id:structureSelect.value, model:false});
  });
  $("#show-notes").addEventListener("click", () => {
    if (!engine) {
      showGuide("sources");
      return;
    }
    showFull = !showFull;
    engine.info();
    if (showFull) $("#info-card").scrollIntoView({block:"nearest"});
  });
  function renderProfile(width, height, view) {
    const mobile = touchLayout.matches;
    const light = lightRendering.getAttribute("aria-pressed") === "true";
    const isSection = view === "cut" || view === "pl";
    const pixels = width * height;
    const deviceRatio = window.devicePixelRatio || 1;
    const qualityBudget = mobile ? 2800000 : 6000000;
    const lightBudget = mobile ? 420000 : 720000;
    const ratio = light
      ? Math.min(.75, Math.sqrt(lightBudget / pixels))
      : Math.min(3, Math.max(2.5, deviceRatio * 1.2), Math.sqrt(qualityBudget / pixels));
    return {
      ratio,
      samples: light ? (isSection ? 390 : 300) : (mobile ? 560 : 780),
      detailed: !light,
    };
  }

  lightRendering.addEventListener("click", () => {
    const enabled = lightRendering.getAttribute("aria-pressed") === "true";
    lightRendering.setAttribute("aria-pressed", String(!enabled));
    engine?.refreshResolution();
  });

  naturalColors.addEventListener("click", () => {
    const next = naturalColors.getAttribute("aria-pressed") !== "true";
    naturalColors.setAttribute("aria-pressed", String(next));
    naturalColors.title = next ? "Вернуться к цветам отделов" : "Показать естественные оттенки тканей";
    engine?.setNaturalColors(next);
  });

  $("#lab").addEventListener("click", (event) => {
    if (event.isTrusted) labelsManuallySet = true;
  });
  $("#view").addEventListener("click", (event) => {
    const button = event.target.closest("[data-v]");
    const labels = $("#lab");
    if (button?.dataset.v === "cut" && activeModel === 9 && !touchLayout.matches &&
        !labelsManuallySet && labels.getAttribute("aria-pressed") !== "true") labels.click();
  });

  function expandViewer(expanded) {
    viewer.classList.toggle("viewer-expanded", expanded);
    document.documentElement.classList.toggle("viewer-locked", expanded);
    $(".viewer-header").hidden = !expanded;
    expandButton.hidden = expanded;
    for (const element of background) element.inert = expanded;
    if (expanded) {
      viewer.setAttribute("role", "dialog");
      viewer.setAttribute("aria-modal", "true");
      viewer.setAttribute("aria-labelledby", "viewer-title");
      collapseButton.focus({preventScroll:true});
    } else {
      viewer.removeAttribute("role");
      viewer.removeAttribute("aria-modal");
      viewer.removeAttribute("aria-labelledby");
      expandButton.focus({preventScroll:true});
    }
  }

  expandButton.addEventListener("click", () => expandViewer(true));
  collapseButton.addEventListener("click", () => expandViewer(false));
  viewer.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && viewer.classList.contains("viewer-expanded")) {
      event.preventDefault();
      expandViewer(false);
    }
  });

  function showReadyStatus() {
    $("#status").textContent = panButton.getAttribute("aria-pressed") === "true" ? "Сдвиг камеры" : "3D-модель";
  }

  function setPanMode(enabled) {
    panButton.setAttribute("aria-pressed", String(enabled));
    viewer.closest(".workspace").classList.toggle("pan-mode", enabled);
    engine?.setPanMode(enabled);
    showReadyStatus();
  }

  $("#camera-tools").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button?.id === "pan-camera") setPanMode(panButton.getAttribute("aria-pressed") !== "true");
    else if (button?.id === "reset-camera") engine?.resetCamera();
    else if (button?.dataset.zoom) engine?.zoom(Number(button.dataset.zoom));
  });

  function showGuide(type) {
    $("#guide-body").innerHTML = type === "sources" ?
      '<h2>Источники</h2><p><strong>Анатомия центральной нервной системы.</strong> Учебно-методическое пособие. Составители А. Савина и А. Беликова, УрФУ, Екатеринбург, 2026.</p><p>Геометрия взята из учебной HTML-модели Савиной А. И. и основана на BodyParts3D, © The Database Center for Life Science. Сетки в исходной модели упрощены, внутренние структуры и проводящие пути местами показаны схематично.</p><p><a href="https://creativecommons.org/licenses/by-sa/2.1/jp/">Лицензия геометрии CC BY-SA 2.1 JP</a></p>' :
      '<h2>Как пользоваться</h2><ul><li>Выберите модель в каталоге. В строке поиска можно ввести русское или латинское название.</li><li>Перетащите модель для поворота. Колесо мыши и щипок меняют масштаб. Нажмите кнопку с четырьмя стрелками и перетаскивайте, чтобы двигать камеру. На компьютере также работают Shift с перетаскиванием или стрелками. По умолчанию модель отображается в высоком качестве с детальным освещением. «Лёгкий режим» снижает разрешение и упрощает материал.</li><li>Выберите структуру в списке или поиске, чтобы приблизить её. Для внутренних структур атлас открывает подходящий срез или вид изнутри. Ползунки меняют положение среза и раздвигают части модели. «Естественные цвета» переключают палитру модели и срезов.</li><li>Включите «Подписи» для названий. В режиме «Самопроверка» нажмите на знак вопроса, чтобы открыть ответ.</li></ul>';
    if (!dialog.open) dialog.showModal();
  }
  $("#help").onclick = () => showGuide("help");
  $("#sources").onclick = () => showGuide("sources");
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });

  function makeSectionPalette() {
    // Anatomical label IDs from the atlas volume. Colors approximate gross tissue appearance.
    const colorGroups = [
      {color:0xb29489, ids:[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 39, 58, 59, 100, 101, 198]},
      {color:0xe4d2b7, ids:[18, 19, 20, 21, 22, 30, 33, 35, 36, 37, 48, 50, 51, 52, 57, 60, 64, 71, 72, 73, 74, 78, 79, 88, 89, 91, 102, 108, 109, 119, 124, 125, 126, 131, 132, 133, 135, 140, 141, 142, 211, 217, 233]},
      {color:0xb49180, ids:[23, 24, 27, 40, 45, 46, 49, 53, 54, 55, 56, 103, 104, 105, 106]},
      {color:0xc2a78b, ids:[25, 26]},
      {color:0xa98276, ids:[28, 29, 41, 44, 62, 63, 67, 68, 77, 80, 81, 82, 83, 84, 85, 86, 87, 92, 130]},
      {color:0x5d4944, ids:[31, 34, 47, 110, 112, 136, 199]},
      {color:0x855446, ids:[32, 42, 43]},
      {color:0x64504c, ids:[66]},
    ];
    const pixels = new Uint8Array(256 * 4);
    const set = (id, value) => pixels.set([value >> 16 & 255, value >> 8 & 255, value & 255, 255], id * 4);
    for (let id = 0; id < 256; id++) set(id, 0xb9a094);
    for (const {color, ids} of colorGroups) for (const id of ids) set(id, color);
    return pixels;
  }

  function clearOutline() {
    structureOutline.hidden = true;
    if (loadState === "ready") showReadyStatus();
  }

  function drawStructureOutline(pixels, width, height, id, parts) {
    const mask = new Uint8Array(width * height);
    let left = width, right = -1, top = height, bottom = -1;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      const source = (height - 1 - y) * width * 4;
      for (let x = 0; x < width; x++) {
        const offset = source + x * 4;
        const part = pixels[offset + 3] & 127;
        if (!part || !(parts ? parts.has(part) : pixels[offset] === id)) continue;
        mask[row + x] = 1;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    if (right < 0) return false;

    const context = structureOutline.getContext("2d");
    structureOutline.width = width;
    structureOutline.height = height;
    const image = context.createImageData(width, height);
    const line = Math.max(1, Math.round(2 * width / $("#stage").clientWidth));
    const radius = line + 1;

    // Draw the edge outside the mask so the atlas colors remain visible inside it.
    for (let y = Math.max(0, top - radius); y <= Math.min(height - 1, bottom + radius); y++) {
      for (let x = Math.max(0, left - radius); x <= Math.min(width - 1, right + radius); x++) {
        if (mask[y * width + x]) continue;
        let distance = radius * radius + 1;
        for (let dy = Math.max(-radius, -y); dy <= Math.min(radius, height - 1 - y); dy++) {
          const row = (y + dy) * width;
          for (let dx = Math.max(-radius, -x); dx <= Math.min(radius, width - 1 - x); dx++) {
            const squared = dx * dx + dy * dy;
            if (squared < distance && mask[row + x + dx]) distance = squared;
          }
        }
        if (distance > radius * radius) continue;
        const offset = (y * width + x) * 4;
        const bright = distance <= line * line;
        image.data[offset] = bright ? 105 : 12;
        image.data[offset + 1] = bright ? 239 : 75;
        image.data[offset + 2] = bright ? 255 : 86;
        image.data[offset + 3] = bright ? 255 : 200;
      }
    }
    context.putImageData(image, 0, 0);
    structureOutline.hidden = false;
    return true;
  }

  function drawStructureMarker(point) {
    if (!point) {
      $("#status").textContent = "Структура вне текущего ракурса";
      return;
    }
    const stage = $("#stage");
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    structureOutline.width = Math.round(stage.clientWidth * scale);
    structureOutline.height = Math.round(stage.clientHeight * scale);
    const context = structureOutline.getContext("2d");
    context.scale(scale, scale);
    context.beginPath();
    context.arc(point.x * stage.clientWidth, point.y * stage.clientHeight, 6, 0, Math.PI * 2);
    context.strokeStyle = "#14424d";
    context.lineWidth = 5;
    context.stroke();
    context.strokeStyle = "#72edff";
    context.lineWidth = 2.5;
    context.stroke();
    structureOutline.hidden = false;
  }

  function start3D() {
    if (loadState !== "idle") return;
    if (!window.WebGL2RenderingContext || !window.Worker || !window.DecompressionStream) {
      window.atlasUI.fallback(false);
      return;
    }
    loadState = "loading";
    launch.hidden = false;
    launchMessage.hidden = false;
    launchMessage.textContent = "Загружаем модель…";
    $("#status").textContent = "Загрузка 3D";
    $("#load-progress").hidden = false;
    startButton.hidden = true;
    const script = document.createElement("script");
    script.src = "engine.js";
    script.addEventListener("error", () => window.atlasUI.fallback(), {once:true});
    document.head.append(script);
  }

  startButton.addEventListener("click", () => {
    if (loadState === "failed") {
      const url = new URL(window.location.href);
      url.searchParams.set("3d", "1");
      url.searchParams.set("model", activeModel);
      window.location.replace(url);
    } else start3D();
  });

  showModel(activeModel);
  showStructureOptions(models[activeModel]);
  window.atlasUI = {
    update: showState,
    model: () => activeModel,
    renderProfile,
    makeSectionPalette,
    clearOutline,
    drawStructureOutline,
    drawStructureMarker,
    ready(api) {
      engine = api;
      showReadyStatus();
      loadState = "ready";
      launch.hidden = true;
      $("#bar").hidden = false;
      document.querySelectorAll("#bar button[disabled],#cam button[disabled],#camera-tools button[disabled]").forEach(button => button.disabled = false);
      if (pending) {
        const requested = pending;
        pending = null;
        choose(requested);
      }
    },
    fallback(canRetry = true) {
      if (viewer.classList.contains("viewer-expanded")) expandViewer(false);
      engine = undefined;
      loadState = "failed";
      clearOutline();
      document.body.classList.remove("ok");
      document.body.classList.add("no-3d");
      $("#status").textContent = "Статический вид";
      $("#bar").hidden = true;
      $("#load-progress").hidden = true;
      launchMessage.hidden = false;
      launchMessage.textContent = canRetry
        ? "3D недоступно. Можно повторить загрузку или изучать атлас по изображениям."
        : "В этом браузере доступен атлас с изображениями и описаниями.";
      startButton.textContent = "Повторить";
      startButton.hidden = !canRetry;
      launch.hidden = false;
    }
  };

  const retry = params.get("3d") === "1";
  if (retry) {
    const url = new URL(window.location.href);
    url.searchParams.delete("3d");
    history.replaceState(null, "", url);
  }
  if (retry || (!touchLayout.matches && !navigator.connection?.saveData)) {
    if (document.readyState === "complete") start3D();
    else window.addEventListener("load", start3D, {once:true});
  } else {
    launchMessage.hidden = true;
    launch.hidden = false;
  }
})();

