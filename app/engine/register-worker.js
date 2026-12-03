// 3D rigid registration with elastix (itk-wasm), in its own worker so the engine stays responsive.
// The wasm pipeline is vendored; setPipelinesBaseUrl keeps it off the default CDN.
import {elastix, setPipelinesBaseUrl} from "../vendor/elastix/index-worker-embedded.min.js";

setPipelinesBaseUrl(new URL("../vendor/elastix", import.meta.url).href);

// Mirrors the original SimpleITK setup where elastix allows: Euler 3D, Mattes MI with 48 bins,
// three-level pyramid, fixed random seed. Values are strings, as in elastix parameter files.
const PARAMETERS = {
  Registration: ["MultiResolutionRegistration"], Transform: ["EulerTransform"],
  Metric: ["AdvancedMattesMutualInformation"], NumberOfHistogramBins: ["48"],
  Optimizer: ["AdaptiveStochasticGradientDescent"], MaximumNumberOfIterations: ["250"], AutomaticScalesEstimation: ["true"],
  AutomaticTransformInitialization: ["true"], AutomaticTransformInitializationMethod: ["GeometricalCenter"],
  NumberOfResolutions: ["3"], FixedImagePyramid: ["FixedSmoothingImagePyramid"], MovingImagePyramid: ["MovingSmoothingImagePyramid"],
  ImagePyramidSchedule: ["4", "4", "4", "2", "2", "2", "1", "1", "1"],
  ImageSampler: ["RandomCoordinate"], NumberOfSpatialSamples: ["20000"], NewSamplesEveryIteration: ["true"], RandomSeed: ["1729"],
  Interpolator: ["LinearInterpolator"], ResampleInterpolator: ["FinalLinearInterpolator"], Resampler: ["DefaultResampler"],
  FixedInternalImagePixelType: ["float"], MovingInternalImagePixelType: ["float"], ResultImagePixelType: ["float"],
  HowToCombineTransforms: ["Compose"], DefaultPixelValue: ["0"],
};

const image = (data, g) => ({
  imageType: {dimension: 3, componentType: "float32", pixelType: "Scalar", components: 1}, name: "image",
  origin: g.origin, spacing: g.spacing, direction: new Float64Array(g.direction.flat()),
  size: [g.shape[2], g.shape[1], g.shape[0]], metadata: new Map(), data,
});

onmessage = async ({data: {id, fixed, moving, geometry}}) => {
  try {
    const {transformParameterObject} = await elastix([PARAMETERS], {fixed: image(fixed, geometry), moving: image(moving, geometry), webWorker: false});
    const map = transformParameterObject.at(-1), p = map.TransformParameters.map(Number);
    postMessage({id, transform: {angles: p.slice(0, 3), translation: p.slice(3, 6), center: map.CenterOfRotationPoint.map(Number), stop: "elastix finished"}});
  } catch (error) {
    postMessage({id, error: String(error?.message ?? error)});
  }
};
