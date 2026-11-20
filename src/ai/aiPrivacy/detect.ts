/**
 * 隐私遮挡主线程推理封装：ImageData → 预处理 → ORT worker → 解码
 * 不做缓存、不吞异常；模型未安装时由 runModel 抛错。
 */
import { runModel } from '../segmentation';
import { decodeYolo, prepCensorInput, prepRatingInput, toRating } from './pure';
import type { CensorBox, RatingResult } from './types';

export async function detectCensors(img: ImageData, threshold: number): Promise<CensorBox[]> {
  const { input, dims } = prepCensorInput(img.data, img.width, img.height);
  const { data, dims: outDims } = await runModel('censor', 'aicheck', input, dims);
  return decodeYolo(data, outDims, dims[3], dims[2], threshold);
}

export async function classifyRating(img: ImageData): Promise<RatingResult> {
  const { input, dims } = prepRatingInput(img.data, img.width, img.height);
  const { data } = await runModel('rating', 'aicheck', input, dims);
  return toRating(data);
}
