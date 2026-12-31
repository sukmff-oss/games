// three.js r160 SkeletonUtils.clone（僅保留本專案使用的蒙皮克隆功能）。
// 來源：https://github.com/mrdoob/three.js/blob/r160/examples/jsm/utils/SkeletonUtils.js
function clone(source) {
  const sourceLookup = new Map();
  const cloneLookup = new Map();
  const cloned = source.clone();

  parallelTraverse(source, cloned, (sourceNode, clonedNode) => {
    sourceLookup.set(clonedNode, sourceNode);
    cloneLookup.set(sourceNode, clonedNode);
  });

  cloned.traverse((node) => {
    if (!node.isSkinnedMesh) return;
    const sourceMesh = sourceLookup.get(node);
    const sourceBones = sourceMesh.skeleton.bones;
    node.skeleton = sourceMesh.skeleton.clone();
    node.bindMatrix.copy(sourceMesh.bindMatrix);
    node.skeleton.bones = sourceBones.map((bone) => cloneLookup.get(bone));
    node.bind(node.skeleton, node.bindMatrix);
  });
  return cloned;
}

function parallelTraverse(a, b, callback) {
  callback(a, b);
  for (let i = 0; i < a.children.length; i++) {
    parallelTraverse(a.children[i], b.children[i], callback);
  }
}

export { clone };
