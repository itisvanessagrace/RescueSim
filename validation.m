function results = validation(varargin)
% VALIDATION RescueSim의 면적, 분류 구성, 확인율, 수용 능력을 독립 계산합니다.
% 기존 6개 인수 형식과 5분류·로봇 8개 인수 형식을 모두 지원합니다.

if nargin == 0
    % 함수 인자 없이 실행할 때 사용할 가상 예시 입력입니다.
    casualtyCounts = [3, 2, 1, 0, 0];
    robotCounts = [1, 2, 1];
elseif nargin == 6
    % 기존 호출 형식은 Black과 White가 없는 것으로 간주해 호환합니다.
    casualtyCounts = [varargin{1:3}, 0, 0];
    robotCounts = [varargin{4:6}];
elseif nargin == 8
    casualtyCounts = [varargin{1:5}];
    robotCounts = [varargin{6:8}];
else
    error('RescueSim:InvalidInput', ...
        '기존 6개 인수 또는 5분류와 로봇 수를 포함한 8개 인수를 입력해야 합니다.');
end

allCounts = [casualtyCounts, robotCounts];
if any(~isfinite(allCounts)) || any(allCounts < 0) || any(allCounts ~= floor(allCounts))
    error('RescueSim:InvalidInput', '모든 인원수와 대수는 유한한 0 이상의 정수여야 합니다.');
end

% Phase 2에서 사용하는 Situation 반경 30m 원의 면적입니다.
situationRadiusMeters = 30;
areaSquareMeters = pi * situationRadiusMeters ^ 2;
totalCasualties = sum(casualtyCounts);

% 부상자가 없는 경우 구성비는 0, 확인율은 계산 불가(NaN)로 둡니다.
if totalCasualties == 0
    densityPerSquareMeter = 0;
    colorRatios = zeros(1, 5);
    confirmedRatePercent = NaN;
    unknownRatePercent = NaN;
else
    densityPerSquareMeter = totalCasualties / areaSquareMeters;
    colorRatios = casualtyCounts / totalCasualties;
    confirmedCount = sum(casualtyCounts(1:4));
    unknownCount = casualtyCounts(5);
    confirmedRatePercent = confirmedCount / totalCasualties * 100;
    unknownRatePercent = unknownCount / totalCasualties * 100;
end
if totalCasualties == 0
    confirmedCount = sum(casualtyCounts(1:4));
    unknownCount = casualtyCounts(5);
end

% 로봇의 1회 최대 수용 능력과 전체 부상자 대비 비율을 계산합니다.
robotCapacities = [1, 2, 4];
totalRobotCapacity = sum(robotCounts .* robotCapacities);
if totalCasualties == 0
    capacityRatioPercent = 0;
else
    capacityRatioPercent = totalRobotCapacity / totalCasualties * 100;
end
capacityDeficit = max(0, totalCasualties - totalRobotCapacity);

results = struct( ...
    'areaSquareMeters', areaSquareMeters, ...
    'totalCasualties', totalCasualties, ...
    'densityPerSquareMeter', densityPerSquareMeter, ...
    'colorRatios', colorRatios, ...
    'confirmedCount', confirmedCount, ...
    'unknownCount', unknownCount, ...
    'confirmedRatePercent', confirmedRatePercent, ...
    'unknownRatePercent', unknownRatePercent, ...
    'totalRobotCapacity', totalRobotCapacity, ...
    'capacityRatioPercent', capacityRatioPercent, ...
    'capacityDeficit', capacityDeficit);

% 출력값은 MATLAB 검증 실행 결과에서 비교할 수 있도록 단위를 포함합니다.
fprintf('Situation 면적: %.6f m^2\n', results.areaSquareMeters);
fprintf('전체 부상자: %d명\n', results.totalCasualties);
fprintf('밀집도: %.9f명/m^2\n', results.densityPerSquareMeter);
fprintf('Red/Yellow/Green/Black/White 구성 비율: %.6f, %.6f, %.6f, %.6f, %.6f\n', results.colorRatios);
fprintf('상태 확인 인원: %d명, 상태 미확인 인원: %d명\n', ...
    results.confirmedCount, results.unknownCount);
fprintf('상태 확인율: %.6f%%, 상태 미확인율: %.6f%%\n', ...
    results.confirmedRatePercent, results.unknownRatePercent);
fprintf('로봇 1회 최대 수용 능력: %d명\n', results.totalRobotCapacity);
fprintf('전체 부상자 대비 수용 능력: %.6f%%\n', results.capacityRatioPercent);
fprintf('수용 능력 부족 인원: %d명\n', results.capacityDeficit);
end
