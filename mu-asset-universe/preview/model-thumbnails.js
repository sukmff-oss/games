import * as THREE from 'three';

function disposeObject(root) {
  if (!root) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const skeletons = new Set();
  root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.isSkinnedMesh && object.skeleton) skeletons.add(object.skeleton);
    const list = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of list) {
      if (!material) continue;
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
  for (const skeleton of skeletons) skeleton.dispose?.();
}

function modelBounds(root) {
  root.updateWorldMatrix(true, true);
  const box = new THREE.Box3();
  root.traverse((object) => {
    if (!object.isMesh || !object.geometry?.attributes?.position) return;
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    const local = object.geometry.boundingBox;
    if (local && !local.isEmpty()) box.union(local.clone().applyMatrix4(object.matrixWorld));
  });
  if (box.isEmpty()) box.setFromObject(root);
  return box;
}

class CardModelPreview {
  constructor(canvas, item, status, loadAsset, generation) {
    this.canvas = canvas;
    this.item = item;
    this.status = status;
    this.loadAsset = loadAsset;
    this.generation = generation;
    this.active = false;
    this.hovered = false;
    this.disposed = false;
    this.loading = false;
    this.renderer = null;
    this.mixer = null;
    this.frameId = 0;
    this.lastFrame = 0;
    this.dragging = false;
    this.didDrag = false;
    this.rotation = 0;
    // 頁面上的 canvas 只負責顯示點陣圖；WebGL 在離屏 canvas 渲染，
    // 卡片離開可見範圍時即可釋放 context，最後一幀仍保留在卡片上。
    this.display = canvas.getContext('2d', { alpha: true });
    this.abort = new AbortController();
    this.bindPointer();
  }

  bindPointer() {
    const options = { signal: this.abort.signal };
    this.canvas.addEventListener('dragstart', (event) => {
      event.preventDefault();
      event.stopPropagation();
    }, options);
    this.canvas.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') {
        this.hovered = true;
        this.requestFrame();
      }
    }, options);
    this.canvas.addEventListener('pointerleave', () => {
      this.hovered = false;
      if (!this.dragging) this.stopFrames();
    }, options);
    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      this.dragging = true;
      this.didDrag = false;
      this.dragX = event.clientX;
      this.startRotation = this.rotation;
      this.canvas.setPointerCapture(event.pointerId);
      this.canvas.style.cursor = 'grabbing';
      event.stopPropagation();
    }, options);
    this.canvas.addEventListener('pointermove', (event) => {
      if (!this.dragging) return;
      const delta = event.clientX - this.dragX;
      if (Math.abs(delta) > 3) this.didDrag = true;
      this.rotation = this.startRotation + delta * 0.012;
      if (this.pivot) this.pivot.rotation.y = this.rotation;
      this.requestFrame();
      event.preventDefault();
    }, options);
    const endDrag = (event) => {
      if (!this.dragging) return;
      this.dragging = false;
      this.canvas.style.cursor = 'grab';
      if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
      if (!this.hovered) this.stopFrames();
    };
    this.canvas.addEventListener('pointerup', endDrag, options);
    this.canvas.addEventListener('pointercancel', endDrag, options);
    this.canvas.addEventListener('click', (event) => {
      if (!this.didDrag) return;
      event.preventDefault();
      event.stopPropagation();
      this.didDrag = false;
    }, options);
  }

  setActive(active) {
    if (this.disposed) return;
    this.active = active;
    if (active) {
      if (!this.model && !this.loading) void this.load();
      else {
        if (this.model && !this.renderer) this.createRenderer();
        this.resize();
        this.render(0);
        this.requestFrame();
      }
    } else {
      this.stopFrames();
      this.releaseRenderer();
    }
  }

  async load() {
    this.loading = true;
    this.canvas.setAttribute('aria-busy', 'true');
    this.status.textContent = '載入 3D 模型…';
    this.status.hidden = false;
    try {
      const { gltf } = await this.loadAsset(this.item);
      if (this.disposed || !this.active || this.generation !== this.managerGeneration) {
        disposeObject(gltf.scene);
        return;
      }
      this.scene = new THREE.Scene();
      this.scene.add(new THREE.HemisphereLight(0xb9cee8, 0x30261e, 1.65));
      const key = new THREE.DirectionalLight(0xffe4bd, 2.8);
      key.position.set(3, 4, 4);
      this.scene.add(key);
      const rim = new THREE.DirectionalLight(0x85b8ff, 1.35);
      rim.position.set(-3, 2, -3);
      this.scene.add(rim);

      this.pivot = new THREE.Group();
      this.pivot.rotation.y = this.rotation;
      this.scene.add(this.pivot);
      this.model = gltf.scene;
      this.pivot.add(this.model);

      const initialBox = modelBounds(this.model);
      if (!initialBox.isEmpty()) {
        const center = initialBox.getCenter(new THREE.Vector3());
        this.model.position.x -= center.x;
        this.model.position.y -= initialBox.min.y;
        this.model.position.z -= center.z;
      }
      this.model.traverse((object) => {
        if (object.isMesh) object.frustumCulled = false;
      });
      const idle = gltf.animations.find((clip) => clip.name === 'idle') || gltf.animations[0];
      if (idle) {
        this.mixer = new THREE.AnimationMixer(this.model);
        this.mixer.clipAction(idle).play();
        this.mixer.update(0);
      }

      this.createRenderer();
      this.camera = new THREE.PerspectiveCamera(32, 1.5, 0.01, 100);
      this.fitCamera();
      this.resizeObserver = new ResizeObserver(() => {
        this.resize();
        this.render(0);
        this.requestFrame();
      });
      this.resizeObserver.observe(this.canvas);
      this.resize();
      this.render(0);
      this.canvas.dataset.ready = 'true';
      this.canvas.setAttribute('aria-busy', 'false');
      this.status.hidden = true;
      if (this.hovered) this.requestFrame();
    } catch (error) {
      if (this.disposed) return;
      this.status.textContent = `3D 模型載入失敗：${error.message}`;
      this.status.classList.add('error');
      this.canvas.dataset.ready = 'error';
      this.canvas.setAttribute('aria-busy', 'false');
    } finally {
      this.loading = false;
    }
  }

  createRenderer() {
    if (this.renderer || this.disposed || !this.model) return;
    if (!this.display) throw new Error('瀏覽器無法建立卡片顯示畫布');
    this.renderCanvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.renderCanvas, antialias: true, alpha: true, powerPreference: 'low-power', preserveDrawingBuffer: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.manager?.didCreate(this);
  }

  fitCamera() {
    const box = modelBounds(this.model);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const aspect = Math.max(this.canvas.clientWidth / Math.max(this.canvas.clientHeight, 1), 0.5);
    const span = Math.max(size.y, size.x / aspect, size.z * 0.65, 0.1);
    const distance = span / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5))) * 1.28;
    const target = new THREE.Vector3(0, Math.max(size.y * 0.5, center.y), 0);
    const direction = new THREE.Vector3(0.32, 0.17, 1).normalize();
    this.camera.position.copy(target).addScaledVector(direction, distance);
    this.camera.near = Math.max(0.005, distance / 100);
    this.camera.far = Math.max(30, distance * 8);
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();

    const radius = Math.max(size.x, size.z, size.y * 0.48) * 0.72;
    this.ground = new THREE.Mesh(
      new THREE.CircleGeometry(Math.max(radius, 0.2), 40).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x141b22, roughness: 1, transparent: true, opacity: 0.78 }),
    );
    this.ground.position.y = -0.012;
    this.scene.add(this.ground);
  }

  resize() {
    if (!this.renderer || this.disposed) return;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  requestFrame() {
    if (!this.active || this.disposed || !this.renderer || this.frameId) return;
    this.frameId = requestAnimationFrame((now) => {
      this.frameId = 0;
      if (!this.active || this.disposed) return;
      const dt = this.lastFrame ? Math.min((now - this.lastFrame) / 1000, 0.05) : 0;
      this.lastFrame = now;
      this.render(dt);
      if (this.hovered || this.dragging) this.requestFrame();
      else this.lastFrame = 0;
    });
  }

  render(dt) {
    if (!this.renderer || this.disposed) return;
    if (this.mixer && dt > 0 && (this.hovered || this.dragging)) this.mixer.update(dt);
    this.renderer.clear(true, true, true);
    this.renderer.render(this.scene, this.camera);
    if (this.canvas.width !== this.renderCanvas.width) this.canvas.width = this.renderCanvas.width;
    if (this.canvas.height !== this.renderCanvas.height) this.canvas.height = this.renderCanvas.height;
    this.display.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.display.drawImage(this.renderCanvas, 0, 0);
  }

  stopFrames() {
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.lastFrame = 0;
  }

  releaseRenderer() {
    if (!this.renderer) return;
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.manager?.didDispose(this);
    this.renderer = null;
    this.renderCanvas = null;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stopFrames();
    this.abort.abort();
    this.resizeObserver?.disconnect();
    this.mixer?.stopAllAction();
    this.mixer?.uncacheRoot(this.model);
    if (this.ground) disposeObject(this.ground);
    disposeObject(this.model);
    this.releaseRenderer();
    this.scene = null;
    this.model = null;
    this.mixer = null;
  }
}

export class ModelThumbnailManager {
  constructor({ loadAsset }) {
    this.loadAsset = loadAsset;
    this.instances = new Set();
    this.generation = 0;
    this.totalCreated = 0;
    this.totalDisposed = 0;
  }

  clear() {
    this.generation += 1;
    this.observer?.disconnect();
    this.observer = null;
    for (const instance of this.instances) instance.dispose();
    this.instances.clear();
  }

  mount(grid, byId) {
    this.clear();
    const canvases = [...grid.querySelectorAll('canvas[data-model-thumb]')];
    if (!canvases.length) return;
    for (const canvas of canvases) {
      const card = canvas.closest('[data-asset]');
      const item = byId.get(card?.dataset.asset);
      if (!item) continue;
      const instance = new CardModelPreview(canvas, item, card.querySelector('.model-thumb-status'), this.loadAsset, this.generation);
      instance.manager = this;
      instance.managerGeneration = this.generation;
      this.instances.add(instance);
    }
    if (!('IntersectionObserver' in window)) {
      for (const instance of this.instances) instance.setActive(true);
      return;
    }
    this.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const instance = [...this.instances].find((candidate) => candidate.canvas === entry.target);
        instance?.setActive(entry.isIntersecting);
      }
    }, { root: grid, threshold: 0.08 });
    for (const instance of this.instances) this.observer.observe(instance.canvas);
  }

  didCreate() { this.totalCreated += 1; }
  didDispose() { this.totalDisposed += 1; }
  stats() {
    return {
      cards: this.instances.size,
      liveContexts: [...this.instances].filter((instance) => instance.renderer && !instance.disposed).length,
      ready: [...this.instances].filter((instance) => instance.canvas.dataset.ready === 'true').length,
      totalCreated: this.totalCreated,
      totalDisposed: this.totalDisposed,
    };
  }
}
