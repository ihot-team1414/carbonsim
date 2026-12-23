// Written by tools/robots/shells.ts from the meshes on screen. What sticks out of
// each robot's colliders. An arm runs into things with these as well, but pieces
// do not meet them.
import type { LinkCollider } from '../../../shared/robot'

export const shells: Record<string, LinkCollider[]> = {
  '125': [
    { link: 'arm', at: [0.39, 0.187, -0.008], shape: { type: 'box', half: [0.091, 0.11, 0.052] } },
    { link: 'arm', at: [0.192, -0.003, 0], shape: { type: 'box', half: [0.04, 0.03, 0.007] } },
    { link: 'arm', at: [-0.04, 0, 0.027], shape: { type: 'box', half: [0.026, 0.064, 0.073] } },
    {
      link: 'arm',
      at: [0.253, 0.183, -0.001],
      shape: { type: 'box', half: [0.023, 0.031, 0.133] },
    },
    { link: 'arm', at: [0.046, -0.116, 0], shape: { type: 'box', half: [0.047, 0.037, 0.135] } },
    { link: 'arm', at: [0.203, 0.091, 0], shape: { type: 'box', half: [0.056, 0.062, 0.134] } },
    { link: 'arm', at: [0.28, 0.064, 0], shape: { type: 'box', half: [0.018, 0.016, 0.007] } },
    {
      link: 'arm',
      at: [0.096, -0.013, -0.126],
      shape: { type: 'box', half: [0.049, 0.065, 0.009] },
    },
    {
      link: 'arm',
      at: [0.066, -0.005, 0.032],
      shape: { type: 'box', half: [0.079, 0.073, 0.103] },
    },
    {
      link: 'stage 1',
      at: [-0.232, -0.164, 0],
      shape: { type: 'box', half: [0.026, 0.032, 0.034] },
    },
    { link: 'stage 1', at: [0.236, 0.166, 0], shape: { type: 'box', half: [0.02, 0.026, 0.029] } },
    {
      link: 'stage 2',
      at: [-0.254, -0.179, 0],
      shape: { type: 'box', half: [0.013, 0.018, 0.023] },
    },
    { link: 'stage 2', at: [0.252, 0.177, 0], shape: { type: 'box', half: [0.014, 0.019, 0.022] } },
    {
      link: 'stage 3',
      at: [-0.239, -0.168, 0],
      shape: { type: 'box', half: [0.009, 0.013, 0.016] },
    },
    { link: 'stage 3', at: [0.233, 0.16, 0], shape: { type: 'box', half: [0.044, 0.049, 0.029] } },
    {
      link: 'claw',
      at: [-0.136, 0.317, 0.017],
      shape: { type: 'box', half: [0.072, 0.049, 0.201] },
    },
    {
      link: 'claw',
      at: [-0.041, 0.128, -0.161],
      shape: { type: 'box', half: [0.092, 0.052, 0.071] },
    },
    {
      link: 'claw',
      at: [-0.029, 0.079, 0.084],
      shape: { type: 'box', half: [0.062, 0.092, 0.156] },
    },
  ],
  '695': [
    {
      link: 'stage',
      at: [0.306, 0.365, -0.13],
      shape: { type: 'box', half: [0.089, 0.093, 0.016] },
    },
    {
      link: 'stage',
      at: [0.306, 0.364, 0.13],
      shape: { type: 'box', half: [0.089, 0.093, 0.017] },
    },
    {
      link: 'stage',
      at: [0.134, 0.186, -0.13],
      shape: { type: 'box', half: [0.079, 0.081, 0.016] },
    },
    { link: 'stage', at: [0.133, 0.185, 0.13], shape: { type: 'box', half: [0.078, 0.08, 0.017] } },
    { link: 'stage', at: [0.422, 0.482, 0], shape: { type: 'box', half: [0.016, 0.017, 0.147] } },
    { link: 'stage', at: [0.49, 0.531, 0], shape: { type: 'box', half: [0.042, 0.023, 0.226] } },
    { link: 'stage', at: [-0.005, 0.018, 0], shape: { type: 'box', half: [0.034, 0.038, 0.248] } },
    { link: 'stage', at: [0.03, 0.078, 0], shape: { type: 'box', half: [0.016, 0.017, 0.147] } },
    {
      link: 'inner stage',
      at: [-0.011, 0.013, 0],
      shape: { type: 'box', half: [0.028, 0.039, 0.214] },
    },
    {
      link: 'inner stage',
      at: [0.238, 0.291, -0.08],
      shape: { type: 'box', half: [0.098, 0.101, 0.016] },
    },
    {
      link: 'inner stage',
      at: [0.238, 0.291, 0.079],
      shape: { type: 'box', half: [0.098, 0.102, 0.016] },
    },
    {
      link: 'inner stage',
      at: [0.382, 0.439, -0.001],
      shape: { type: 'box', half: [0.036, 0.036, 0.096] },
    },
    {
      link: 'inner stage',
      at: [0.47, 0.545, 0],
      shape: { type: 'box', half: [0.043, 0.058, 0.098] },
    },
    {
      link: 'inner stage',
      at: [0.073, 0.121, -0.08],
      shape: { type: 'box', half: [0.057, 0.058, 0.017] },
    },
    {
      link: 'inner stage',
      at: [0.073, 0.12, 0.079],
      shape: { type: 'box', half: [0.057, 0.059, 0.017] },
    },
    {
      link: 'carriage',
      at: [0.452, -0.021, 0],
      shape: { type: 'box', half: [0.058, 0.061, 0.18] },
    },
    {
      link: 'carriage',
      at: [0.15, -0.137, 0.001],
      shape: { type: 'box', half: [0.042, 0.03, 0.154] },
    },
    {
      link: 'carriage',
      at: [0.226, -0.188, 0.03],
      shape: { type: 'box', half: [0.033, 0.091, 0.186] },
    },
    {
      link: 'carriage',
      at: [0.292, -0.178, 0],
      shape: { type: 'box', half: [0.025, 0.024, 0.18] },
    },
    {
      link: 'carriage',
      at: [0.312, -0.066, 0],
      shape: { type: 'box', half: [0.048, 0.056, 0.18] },
    },
    {
      link: 'carriage',
      at: [0.078, 0.049, -0.16],
      shape: { type: 'box', half: [0.1, 0.102, 0.021] },
    },
    {
      link: 'carriage',
      at: [0.018, 0.061, -0.087],
      shape: { type: 'box', half: [0.051, 0.054, 0.036] },
    },
    {
      link: 'carriage',
      at: [0.017, 0.061, 0.087],
      shape: { type: 'box', half: [0.052, 0.054, 0.036] },
    },
    {
      link: 'carriage',
      at: [0.078, 0.049, 0.159],
      shape: { type: 'box', half: [0.1, 0.102, 0.021] },
    },
  ],
  '971': [
    {
      link: 'proximal',
      at: [-0.015, -0.454, 0.097],
      shape: { type: 'box', half: [0.04, 0.096, 0.046] },
    },
    {
      link: 'proximal',
      at: [0, -0.003, 0.176],
      shape: { type: 'box', half: [0.148, 0.146, 0.01] },
    },
    {
      link: 'distal',
      at: [-0.014, 0.042, -0.007],
      shape: { type: 'box', half: [0.051, 0.114, 0.095] },
    },
    {
      link: 'roll',
      at: [-0.003, 0.085, 0.005],
      shape: { type: 'box', half: [0.042, 0.019, 0.047] },
    },
    { link: 'roll', at: [-0.025, 0.804, 0], shape: { type: 'box', half: [0.09, 0.072, 0.039] } },
    { link: 'roll', at: [0.22, 0.915, 0.023], shape: { type: 'box', half: [0.058, 0.129, 0.072] } },
    {
      link: 'roll',
      at: [0.194, 0.882, 0.147],
      shape: { type: 'box', half: [0.032, 0.083, 0.051] },
    },
    {
      link: 'roll',
      at: [-0.254, 0.907, 0.034],
      shape: { type: 'box', half: [0.035, 0.125, 0.074] },
    },
    {
      link: 'roll',
      at: [-0.219, 0.864, 0.161],
      shape: { type: 'box', half: [0.06, 0.082, 0.053] },
    },
    {
      link: 'wrist',
      at: [-0.221, -0.02, 0.04],
      shape: { type: 'box', half: [0.014, 0.096, 0.085] },
    },
  ],
  '1561': [
    {
      link: 'shooter',
      at: [-0.129, 0.173, 0.004],
      shape: { type: 'box', half: [0.032, 0.031, 0.247] },
    },
    {
      link: 'shooter',
      at: [-0.258, 0.205, -0.182],
      shape: { type: 'box', half: [0.096, 0.063, 0.061] },
    },
    {
      link: 'shooter',
      at: [-0.257, 0.205, 0.197],
      shape: { type: 'box', half: [0.095, 0.063, 0.056] },
    },
    {
      link: 'shooter',
      at: [-0.081, 0.036, 0.004],
      shape: { type: 'box', half: [0.021, 0.021, 0.247] },
    },
    {
      link: 'shooter',
      at: [-0.113, 0.1, 0.005],
      shape: { type: 'box', half: [0.098, 0.042, 0.248] },
    },
    {
      link: 'shooter',
      at: [-0.338, 0.379, 0.004],
      shape: { type: 'box', half: [0.016, 0.016, 0.247] },
    },
    {
      link: 'shooter',
      at: [-0.289, 0.036, 0.009],
      shape: { type: 'box', half: [0.037, 0.021, 0.133] },
    },
    {
      link: 'shooter',
      at: [-0.311, 0.099, 0.009],
      shape: { type: 'box', half: [0.098, 0.042, 0.178] },
    },
    {
      link: 'shooter',
      at: [-0.336, 0.316, 0.005],
      shape: { type: 'box', half: [0.078, 0.047, 0.248] },
    },
    {
      link: 'shooter',
      at: [-0.241, 0.284, 0.004],
      shape: { type: 'box', half: [0.015, 0.015, 0.247] },
    },
    {
      link: 'shooter',
      at: [-0.466, 0.21, 0.009],
      shape: { type: 'box', half: [0.016, 0.025, 0.128] },
    },
    {
      link: 'shooter',
      at: [-0.39, 0.227, -0.15],
      shape: { type: 'box', half: [0.036, 0.041, 0.014] },
    },
    {
      link: 'shooter',
      at: [-0.39, 0.227, 0.169],
      shape: { type: 'box', half: [0.036, 0.041, 0.013] },
    },
    {
      link: 'shooter',
      at: [-0.43, 0.247, 0.01],
      shape: { type: 'box', half: [0.02, 0.02, 0.145] },
    },
    {
      link: 'shooter',
      at: [-0.404, 0.183, -0.112],
      shape: { type: 'box', half: [0.047, 0.041, 0.022] },
    },
    {
      link: 'shooter',
      at: [-0.402, 0.183, 0.131],
      shape: { type: 'box', half: [0.048, 0.041, 0.024] },
    },
  ],
  '1727': [
    {
      link: 'elevator',
      at: [0, -0.02, -0.009],
      shape: { type: 'box', half: [0.066, 0.047, 0.202] },
    },
    {
      link: 'elevator',
      at: [0.065, 0.239, -0.151],
      shape: { type: 'box', half: [0.141, 0.08, 0.027] },
    },
    {
      link: 'elevator',
      at: [0.068, 0.239, 0.151],
      shape: { type: 'box', half: [0.142, 0.08, 0.027] },
    },
    {
      link: 'elevator',
      at: [0.163, 0.4, -0.149],
      shape: { type: 'box', half: [0.142, 0.079, 0.025] },
    },
    {
      link: 'elevator',
      at: [0.164, 0.4, 0.149],
      shape: { type: 'box', half: [0.141, 0.08, 0.025] },
    },
    {
      link: 'elevator',
      at: [0.279, 0.658, 0],
      shape: { type: 'box', half: [0.104, 0.047, 0.175] },
    },
    {
      link: 'elevator',
      at: [-0.019, 0.093, 0.001],
      shape: { type: 'box', half: [0.08, 0.066, 0.19] },
    },
    { link: 'elevator', at: [0.088, 0.109, 0], shape: { type: 'box', half: [0.027, 0.048, 0.13] } },
    { link: 'elevator', at: [0.12, 0.499, 0], shape: { type: 'box', half: [0.01, 0.018, 0.175] } },
    {
      link: 'elevator',
      at: [0.238, 0.546, 0],
      shape: { type: 'box', half: [0.107, 0.065, 0.175] },
    },
    { link: 'elevator', at: [0.355, 0.58, 0], shape: { type: 'box', half: [0.01, 0.03, 0.146] } },
    {
      link: 'second stage',
      at: [0.027, 0.024, -0.12],
      shape: { type: 'box', half: [0.066, 0.051, 0.035] },
    },
    {
      link: 'second stage',
      at: [0.027, 0.024, 0.12],
      shape: { type: 'box', half: [0.067, 0.051, 0.035] },
    },
    { link: 'third stage', at: [0.001, 0, 0], shape: { type: 'box', half: [0.029, 0.024, 0.095] } },
    {
      link: 'third stage',
      at: [0.313, 0.684, 0],
      shape: { type: 'box', half: [0.064, 0.054, 0.1] },
    },
    {
      link: 'third stage',
      at: [0.624, 0.716, -0.001],
      shape: { type: 'box', half: [0.008, 0.016, 0.196] },
    },
    {
      link: 'third stage',
      at: [0.449, 0.644, 0],
      shape: { type: 'box', half: [0.072, 0.059, 0.107] },
    },
    {
      link: 'third stage',
      at: [0.451, 0.746, 0],
      shape: { type: 'box', half: [0.074, 0.042, 0.173] },
    },
    {
      link: 'third stage',
      at: [0.557, 0.595, 0.001],
      shape: { type: 'box', half: [0.027, 0.033, 0.12] },
    },
    {
      link: 'third stage',
      at: [0.55, 0.689, -0.001],
      shape: { type: 'box', half: [0.025, 0.045, 0.197] },
    },
    {
      link: 'gas spring',
      at: [-0.113, 0.089, 0.179],
      shape: { type: 'box', half: [0.119, 0.09, 0.019] },
    },
    {
      link: 'gas spring',
      at: [-0.038, 0.029, -0.179],
      shape: { type: 'box', half: [0.044, 0.03, 0.019] },
    },
    {
      link: 'gas spring',
      at: [-0.152, 0.119, -0.189],
      shape: { type: 'box', half: [0.081, 0.06, 0.009] },
    },
    {
      link: 'gas rod',
      at: [-0.3, 0.226, -0.178],
      shape: { type: 'box', half: [0.105, 0.079, 0.018] },
    },
    {
      link: 'gas rod',
      at: [-0.3, 0.226, 0.178],
      shape: { type: 'box', half: [0.105, 0.079, 0.018] },
    },
  ],
  '2614': [
    {
      link: 'stage',
      at: [0.244, 0.214, -0.132],
      shape: { type: 'box', half: [0.075, 0.085, 0.006] },
    },
    {
      link: 'stage',
      at: [0.245, 0.212, 0.132],
      shape: { type: 'box', half: [0.073, 0.085, 0.006] },
    },
    {
      link: 'stage',
      at: [0.416, 0.404, 0.132],
      shape: { type: 'box', half: [0.096, 0.114, 0.006] },
    },
    {
      link: 'stage',
      at: [0.533, 0.601, 0.138],
      shape: { type: 'box', half: [0.045, 0.082, 0.034] },
    },
    {
      link: 'stage',
      at: [0.403, 0.399, -0.132],
      shape: { type: 'box', half: [0.081, 0.093, 0.006] },
    },
    {
      link: 'stage',
      at: [0.532, 0.59, -0.138],
      shape: { type: 'box', half: [0.044, 0.092, 0.034] },
    },
    { link: 'stage', at: [0.142, 0.087, 0], shape: { type: 'box', half: [0.026, 0.034, 0.138] } },
    { link: 'stage', at: [0.083, 0.04, 0], shape: { type: 'box', half: [0.032, 0.034, 0.145] } },
    { link: 'stage', at: [0.039, 0.08, 0], shape: { type: 'box', half: [0.011, 0.005, 0.11] } },
    { link: 'stage', at: [-0.003, 0.018, 0], shape: { type: 'box', half: [0.038, 0.056, 0.16] } },
    { link: 'stage', at: [0.043, 0.028, 0], shape: { type: 'box', half: [0.007, 0.026, 0.106] } },
    {
      link: 'carriage',
      at: [0.01, -0.081, 0.058],
      shape: { type: 'box', half: [0.092, 0.125, 0.081] },
    },
    {
      link: 'carriage',
      at: [0.12, -0.103, 0.047],
      shape: { type: 'box', half: [0.018, 0.044, 0.07] },
    },
    {
      link: 'carriage',
      at: [0.028, -0.123, -0.088],
      shape: { type: 'box', half: [0.111, 0.072, 0.052] },
    },
    {
      link: 'carriage',
      at: [-0.008, 0.026, -0.089],
      shape: { type: 'box', half: [0.108, 0.073, 0.051] },
    },
    { link: 'arm', at: [-0.261, 0.633, -0.03], shape: { type: 'box', half: [0.028, 0.02, 0.03] } },
    {
      link: 'arm',
      at: [-0.177, 0.445, 0.021],
      shape: { type: 'box', half: [0.124, 0.217, 0.002] },
    },
    {
      link: 'arm',
      at: [-0.004, -0.019, -0.048],
      shape: { type: 'box', half: [0.054, 0.065, 0.045] },
    },
    { link: 'arm', at: [-0.045, 0.09, 0.021], shape: { type: 'box', half: [0.09, 0.136, 0.002] } },
    {
      link: 'gripper',
      at: [-0.146, 0.165, -0.009],
      shape: { type: 'box', half: [0.039, 0.108, 0.159] },
    },
    {
      link: 'gripper',
      at: [0.097, 0.215, -0.002],
      shape: { type: 'box', half: [0.03, 0.01, 0.152] },
    },
    {
      link: 'gripper',
      at: [0.003, -0.011, -0.002],
      shape: { type: 'box', half: [0.062, 0.028, 0.152] },
    },
    {
      link: 'gripper',
      at: [0.009, 0.101, -0.012],
      shape: { type: 'box', half: [0.116, 0.084, 0.162] },
    },
  ],
  '2910': [
    { link: 'arm', at: [0.006, -0.062, 0.005], shape: { type: 'box', half: [0.097, 0.15, 0.075] } },
    { link: 'arm', at: [0.311, -0.1, 0], shape: { type: 'box', half: [0.189, 0.015, 0.049] } },
    {
      link: 'wrist',
      at: [-0.046, 0.117, 0.161],
      shape: { type: 'box', half: [0.082, 0.113, 0.026] },
    },
    {
      link: 'wrist',
      at: [-0.051, 0.085, -0.177],
      shape: { type: 'box', half: [0.084, 0.081, 0.005] },
    },
    {
      link: 'wrist',
      at: [-0.015, 0.028, -0.018],
      shape: { type: 'box', half: [0.048, 0.061, 0.136] },
    },
  ],
  '2930': [
    {
      link: 'elevator',
      at: [0.263, 0.877, 0],
      shape: { type: 'box', half: [0.023, 0.024, 0.026] },
    },
    {
      link: 'elevator',
      at: [0.332, 0.801, 0.203],
      shape: { type: 'box', half: [0.062, 0.12, 0.017] },
    },
    {
      link: 'elevator',
      at: [0, 0.071, -0.182],
      shape: { type: 'box', half: [0.04, 0.092, 0.017] },
    },
    {
      link: 'elevator',
      at: [0, 0.072, 0.176],
      shape: { type: 'box', half: [0.039, 0.091, 0.008] },
    },
    { link: 'carriage', at: [0.482, 0.14, 0], shape: { type: 'box', half: [0.039, 0.063, 0.138] } },
    {
      link: 'carriage',
      at: [0.013, 0.138, -0.015],
      shape: { type: 'box', half: [0.037, 0.063, 0.141] },
    },
    {
      link: 'carriage',
      at: [0.127, 0.117, 0.15],
      shape: { type: 'box', half: [0.074, 0.083, 0.064] },
    },
    {
      link: 'carriage',
      at: [0.326, 0.147, -0.107],
      shape: { type: 'box', half: [0.114, 0.053, 0.026] },
    },
    {
      link: 'carriage',
      at: [0.322, 0.147, 0.109],
      shape: { type: 'box', half: [0.119, 0.053, 0.024] },
    },
    {
      link: 'carriage',
      at: [0.124, 0.105, -0.115],
      shape: { type: 'box', half: [0.073, 0.095, 0.063] },
    },
    {
      link: 'carriage',
      at: [0.066, 0.083, -0.007],
      shape: { type: 'box', half: [0.013, 0.008, 0.006] },
    },
    { link: 'stinger', at: [0.306, 0.009, 0], shape: { type: 'box', half: [0.018, 0.05, 0.108] } },
    {
      link: 'stinger',
      at: [-0.218, 0.005, 0],
      shape: { type: 'box', half: [0.018, 0.054, 0.117] },
    },
    {
      link: 'stinger',
      at: [-0.126, 0.043, -0.105],
      shape: { type: 'box', half: [0.04, 0.017, 0.027] },
    },
    {
      link: 'stinger',
      at: [-0.115, 0.015, 0.104],
      shape: { type: 'box', half: [0.051, 0.045, 0.027] },
    },
    { link: 'gripper', at: [0.061, 0.094, 0], shape: { type: 'box', half: [0.006, 0.007, 0.146] } },
    { link: 'gripper', at: [-0.135, 0, 0], shape: { type: 'box', half: [0.073, 0.041, 0.085] } },
    {
      link: 'gripper',
      at: [0.167, 0.029, 0.001],
      shape: { type: 'box', half: [0.044, 0.003, 0.039] },
    },
    { link: 'gripper', at: [0.031, -0.058, 0], shape: { type: 'box', half: [0.07, 0.064, 0.201] } },
    {
      link: 'gripper',
      at: [0.244, -0.047, -0.001],
      shape: { type: 'box', half: [0.141, 0.051, 0.201] },
    },
    {
      link: 'drop',
      at: [0.088, -0.047, 0.002],
      shape: { type: 'box', half: [0.068, 0.018, 0.125] },
    },
    {
      link: 'drop',
      at: [-0.019, 0.005, -0.159],
      shape: { type: 'box', half: [0.029, 0.016, 0.002] },
    },
  ],
  '3494': [
    { link: 'arm', at: [0.501, 0.42, -0.212], shape: { type: 'box', half: [0.169, 0.189, 0.005] } },
    {
      link: 'arm',
      at: [0.767, 0.594, -0.209],
      shape: { type: 'box', half: [0.097, 0.119, 0.007] },
    },
    {
      link: 'arm',
      at: [0.798, 0.673, -0.164],
      shape: { type: 'box', half: [0.031, 0.039, 0.037] },
    },
    { link: 'arm', at: [0.709, 0.574, 0.21], shape: { type: 'box', half: [0.021, 0.022, 0.016] } },
    { link: 'arm', at: [0.814, 0.683, 0.177], shape: { type: 'box', half: [0.046, 0.05, 0.05] } },
    { link: 'arm', at: [0.134, 0.12, -0.216], shape: { type: 'box', half: [0.048, 0.053, 0.009] } },
    { link: 'arm', at: [0.259, 0.216, -0.212], shape: { type: 'box', half: [0.07, 0.09, 0.005] } },
    {
      link: 'forearm',
      at: [0.03, -0.308, 0.165],
      shape: { type: 'box', half: [0.048, 0.222, 0.008] },
    },
    {
      link: 'forearm',
      at: [-0.002, 0, -0.222],
      shape: { type: 'box', half: [0.061, 0.063, 0.013] },
    },
    {
      link: 'forearm',
      at: [0, -0.027, 0.032],
      shape: { type: 'box', half: [0.033, 0.056, 0.203] },
    },
    {
      link: 'gripper',
      at: [-0.018, 0.144, -0.007],
      shape: { type: 'box', half: [0.056, 0.057, 0.16] },
    },
    { link: 'gripper', at: [-0.055, 0.241, 0], shape: { type: 'box', half: [0.053, 0.04, 0.152] } },
    {
      link: 'gripper',
      at: [-0.005, -0.012, -0.188],
      shape: { type: 'box', half: [0.04, 0.041, 0.014] },
    },
    {
      link: 'gripper',
      at: [-0.061, 0.018, -0.152],
      shape: { type: 'box', half: [0.11, 0.068, 0.014] },
    },
    {
      link: 'gripper',
      at: [-0.063, 0.013, 0.14],
      shape: { type: 'box', half: [0.112, 0.063, 0.038] },
    },
    {
      link: 'gripper',
      at: [-0.052, -0.015, -0.014],
      shape: { type: 'box', half: [0.059, 0.024, 0.113] },
    },
    {
      link: 'gripper',
      at: [-0.115, 0.043, -0.015],
      shape: { type: 'box', half: [0.061, 0.033, 0.112] },
    },
  ],
  '6036': [
    {
      link: 'intake',
      at: [0.01, -0.017, 0.318],
      shape: { type: 'box', half: [0.02, 0.025, 0.013] },
    },
    {
      link: 'intake',
      at: [0.01, -0.017, -0.318],
      shape: { type: 'box', half: [0.02, 0.025, 0.013] },
    },
    {
      link: 'intake',
      at: [0.163, 0.049, -0.223],
      shape: { type: 'box', half: [0.092, 0.008, 0.085] },
    },
    {
      link: 'intake',
      at: [0.163, 0.049, 0.223],
      shape: { type: 'box', half: [0.092, 0.008, 0.085] },
    },
    {
      link: 'intake',
      at: [0.292, 0.098, 0.249],
      shape: { type: 'box', half: [0.035, 0.034, 0.055] },
    },
    {
      link: 'link 1',
      at: [0.009, 0.036, -0.157],
      shape: { type: 'box', half: [0.065, 0.094, 0.039] },
    },
    {
      link: 'link 1',
      at: [0.246, 0.627, 0.196],
      shape: { type: 'box', half: [0.152, 0.281, 0.006] },
    },
    {
      link: 'link 1',
      at: [0.007, 0.008, 0.19],
      shape: { type: 'box', half: [0.063, 0.065, 0.012] },
    },
    {
      link: 'link 1',
      at: [0.088, 0.211, 0.196],
      shape: { type: 'box', half: [0.098, 0.134, 0.006] },
    },
    { link: 'link 2', at: [0.054, -0.177, 0], shape: { type: 'box', half: [0.032, 0.026, 0.077] } },
    {
      link: 'link 2',
      at: [0.193, -0.644, 0.002],
      shape: { type: 'box', half: [0.08, 0.063, 0.14] },
    },
    {
      link: 'link 2',
      at: [0.15, -0.493, 0.002],
      shape: { type: 'box', half: [0.074, 0.088, 0.082] },
    },
    { link: 'link 2', at: [0, 0, 0.211], shape: { type: 'box', half: [0.057, 0.057, 0.017] } },
    { link: 'link 2', at: [0, 0, -0.216], shape: { type: 'box', half: [0.016, 0.015, 0.013] } },
    {
      link: 'link 2',
      at: [-0.022, 0.071, 0.018],
      shape: { type: 'box', half: [0.076, 0.076, 0.101] },
    },
  ],
  carbon: [
    {
      link: 'shoulder',
      at: [0.542, 0, 0.135],
      shape: { type: 'box', half: [0.571, 0.029, 0.005] },
    },
    { link: 'shoulder', at: [1.09, 0, 0.005], shape: { type: 'box', half: [0.013, 0.013, 0.03] } },
    {
      link: 'shoulder',
      at: [0.545, 0, 0.046],
      shape: { type: 'box', half: [0.605, 0.059, 0.006] },
    },
    { link: 'elbow', at: [0.419, 0, 0.01], shape: { type: 'box', half: [0.45, 0.055, 0.036] } },
    {
      link: 'wrist',
      at: [0.264, 0.008, 0.236],
      shape: { type: 'box', half: [0.145, 0.056, 0.021] },
    },
    {
      link: 'wrist',
      at: [0.25, -0.006, -0.243],
      shape: { type: 'box', half: [0.159, 0.061, 0.034] },
    },
    {
      link: 'wrist',
      at: [0.119, 0.003, -0.141],
      shape: { type: 'box', half: [0.01, 0.019, 0.068] },
    },
    { link: 'wrist', at: [0.03, 0, 0.016], shape: { type: 'box', half: [0.045, 0.014, 0.034] } },
    {
      link: 'wrist',
      at: [0.119, -0.004, 0.071],
      shape: { type: 'box', half: [0.022, 0.048, 0.125] },
    },
  ],
}
