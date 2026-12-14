# Platform/Render Library - Rendering, audio, input, network

# ============================================================================
# Platform/Render Library
# ============================================================================

# Platform source files (core - always needed for game)
set(PLATFORM_SOURCES
    render/Window.cpp
    render/Mesh.cpp
    render/Shader.cpp
    render/Texture.cpp
    render/Material.cpp
    render/TerrainMaterial.cpp
    render/Camera.cpp
    render/FollowCamera.cpp
    render/Model.cpp
    render/MeshAssetResolve.cpp
    render/Frustum.cpp
    render/AssetManager.cpp
    render/Animation.cpp
    render/Skeleton.cpp
    render/RenderPipeline.cpp
    render/passes/ShadowRenderPass.cpp
    render/passes/OpaqueRenderPass.cpp
    render/passes/TransparentRenderPass.cpp
    render/passes/RenderPassMeshDraw.cpp
    render/systems/RenderSystem.cpp
    render/systems/AnimationSystem.cpp
    render/systems/CameraSystem.cpp
    input/InputSystem.cpp
    network/Socket.cpp
    network/DatagramSocket.cpp
    network/UdpChannel.cpp
    network/InterestManager.cpp
    network/RateLimiter.cpp
    network/ServerAuthority.cpp
    network/NetworkConnection.cpp
    network/NetClient.cpp
    network/NetServer.cpp
    network/NetGateway.cpp
    network/CellLayerAssigner.cpp
    network/ShardPopulationReporter.cpp
    network/TlsSession.cpp
    network/AuthoritativeGameSimulator.cpp
    network/ItemOwnershipReplicationBinding.cpp
    network/TradeReplicationBinding.cpp
    network/systems/NetworkSystem.cpp
    network/systems/ReplicationSystem.cpp
    ../core/ecs/PlayerItemOwnership.cpp
    ../core/ecs/PlayerTrade.cpp
    ../core/network/ItemOwnershipReplication.cpp
    ../core/network/TradeReplication.cpp
    ../core/network/TradeSession.cpp
    ../core/network/ChatMessage.cpp
    ../core/network/CharacterMovementSimulator.cpp
    ../core/network/CryptoSha256.cpp
    ../core/network/SecureCompare.cpp
    ../core/network/UdpMessageAuth.cpp
    ../core/network/UdpDatagramCipher.cpp
    ../core/network/PasswordHasher.cpp
    ../core/network/CredentialStore.cpp
    ../core/network/ScalePolicyConfig.cpp
    ../core/network/LayerInstancePolicy.cpp
    ../core/network/ReplicationTier.cpp
    ../core/network/ReplicationTierThrottle.cpp
    ../core/network/ShardRegistry.cpp
    ../core/network/MigrationToken.cpp
    ../core/network/ZoneScaleConfig.cpp
    ../core/terrain/HeightmapTerrain.cpp
    ../core/terrain/HeightmapTerrainImage.cpp
    physics/SimplePhysicsWorld.cpp
    physics/systems/PhysicsSystem.cpp
    audio/NullAudioBackend.cpp
    audio/AudioSystem.cpp
    ../core/scene/Scene.cpp
    ../core/scene/Prefab.cpp
    ../core/scene/SceneSpawner.cpp
    ../core/scene/SceneSerializer.cpp
)

option(ENGINE_ENABLE_AUDIO "Enable miniaudio audio backend" ON)
if(ENGINE_ENABLE_AUDIO)
    list(APPEND PLATFORM_SOURCES audio/MiniaudioBackend.cpp)
endif()

# Optional: Nuklear UI (only when NUKLEAR_DIR is set)
if(DEFINED NUKLEAR_DIR)
    list(APPEND PLATFORM_SOURCES
        utils/ConsoleRedirect.cpp
        ui/NuklearUI.cpp
        ui/NuklearImpl.cpp
        ui/OverlayWindow.cpp
        ui/Minimap.cpp
        ui/MenuStyle.cpp
        ui/FontLibrary.cpp
        ui/ItemTooltip.cpp
        ui/DecisionPrompt.cpp
        ui/UISystem.cpp
    )
endif()

# Create STATIC library for platform layer (since we have .cpp files)
add_library(Platform STATIC ${PLATFORM_SOURCES})

target_include_directories(Platform PUBLIC
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}>
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/..>  # For engine headers
)
if(ENGINE_ENABLE_AUDIO)
    set(ENGINE_MINIAUDIO_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../third_party/miniaudio")
    if(NOT EXISTS "${ENGINE_MINIAUDIO_DIR}/miniaudio.h")
        message(FATAL_ERROR
            "Missing third_party/miniaudio. Run: git submodule update --init third_party/miniaudio")
    endif()
    target_include_directories(Platform PRIVATE
        $<BUILD_INTERFACE:${ENGINE_MINIAUDIO_DIR}>)
    target_compile_definitions(Platform PUBLIC ENGINE_ENABLE_AUDIO)
    message(STATUS "Audio enabled via miniaudio")
endif()
if(DEFINED NUKLEAR_DIR)
    target_include_directories(Platform PRIVATE ${NUKLEAR_DIR} ${NUKLEAR_DIR}/demo/glfw_opengl3)
    target_compile_definitions(Platform PUBLIC PLATFORM_HAS_NUKLEAR)
endif()

target_compile_features(Platform PUBLIC cxx_std_17)

# Link to engine (platform layer uses engine)
target_link_libraries(Platform PUBLIC Engine)

if(BUILD_ENGINE_PLATFORM)
    set(_ENGINE_TLS_DEFAULT ON)
else()
    set(_ENGINE_TLS_DEFAULT OFF)
endif()
option(ENGINE_ENABLE_TLS "Enable mbedTLS for encrypted TCP connections" ${_ENGINE_TLS_DEFAULT})
if(ENGINE_ENABLE_TLS)
    include(FetchContent)
    FetchContent_Declare(
        mbedtls
        GIT_REPOSITORY https://github.com/Mbed-TLS/mbedtls.git
        GIT_TAG v3.6.2
        GIT_SHALLOW TRUE
    )
    set(ENABLE_PROGRAMS OFF CACHE BOOL "" FORCE)
    set(ENABLE_TESTING OFF CACHE BOOL "" FORCE)
    FetchContent_MakeAvailable(mbedtls)
    if(MSVC)
        # GameEngine root adds /W4 globally; mbedTLS PSA headers use zero-length arrays (C4200).
        foreach(_mbedtls_tgt mbedcrypto mbedx509 mbedtls p256m everest)
            if(TARGET ${_mbedtls_tgt})
                target_compile_options(${_mbedtls_tgt} PRIVATE /wd4200 /wd4244 /WX-)
            endif()
        endforeach()
    endif()
    target_link_libraries(Platform PRIVATE mbedtls)
    target_compile_definitions(Platform PUBLIC ENGINE_ENABLE_TLS)
    message(STATUS "TLS enabled via mbedTLS")
endif()

# ============================================================================
# Rendering Dependencies
# ============================================================================

# Detect platform and set up dependency paths
if(APPLE)
    # macOS: Use Homebrew paths
    if(DEFINED HOMEBREW_PREFIX)
        set(BREW_PREFIX "${HOMEBREW_PREFIX}")
    elseif(EXISTS "/opt/homebrew")
        set(BREW_PREFIX "/opt/homebrew")  # Apple Silicon
    else()
        set(BREW_PREFIX "/usr/local")  # Intel Mac
    endif()
    message(STATUS "Using Homebrew prefix: ${BREW_PREFIX}")
    set(USE_HOMEBREW TRUE)
else()
    set(USE_HOMEBREW FALSE)
endif()

# Project root: RenderingEngine may live at repo/RenderingEngine or repo/external/RenderingEngine
get_filename_component(PROJECT_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../.." ABSOLUTE)
if(NOT EXISTS "${PROJECT_ROOT}/CMakeLists.txt")
    get_filename_component(PROJECT_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../.." ABSOLUTE)
endif()

# Deps resolution (first match wins):
# 1) Parent DEPS_BASE (e.g. camera_system2/libs)
# 2) RenderingEngine/libs (git submodules: glm, glfw, glew, assimp, assimp_lib)
# 3) Sibling ../game_libs (legacy local layout)
get_filename_component(ENGINE_LIBS_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../libs" ABSOLUTE)
if(DEFINED DEPS_BASE)
    set(GAME_LIBS_DIR "${DEPS_BASE}")
    message(STATUS "Using dependencies directory (from parent): ${GAME_LIBS_DIR}")
elseif(EXISTS "${ENGINE_LIBS_DIR}/glm-1.0.2/glm/glm.hpp")
    set(GAME_LIBS_DIR "${ENGINE_LIBS_DIR}")
    message(STATUS "Using RenderingEngine/libs: ${GAME_LIBS_DIR}")
else()
    get_filename_component(GAMES_DIR "${PROJECT_ROOT}/.." ABSOLUTE)
    set(GAME_LIBS_DIR "${GAMES_DIR}/game_libs")
    message(STATUS "Using game_libs directory: ${GAME_LIBS_DIR}")
    if(NOT EXISTS "${GAME_LIBS_DIR}/glm-1.0.2/glm/glm.hpp")
        message(STATUS "  Tip: init engine deps with: git -C RenderingEngine submodule update --init --recursive")
    endif()
endif()

set(ENGINE_STB_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../third_party/stb")
if(NOT EXISTS "${ENGINE_STB_DIR}/stb_image.h")
    message(FATAL_ERROR "Missing third_party/stb. Run: git submodule update --init third_party/stb")
endif()
target_include_directories(Platform PUBLIC "${ENGINE_STB_DIR}")

# OpenGL support
find_package(OpenGL REQUIRED)
target_link_libraries(Platform PUBLIC OpenGL::GL)

# GLEW for OpenGL extensions
set(GLEW_FOUND_LOCAL FALSE)

if(USE_HOMEBREW)
    # macOS: Use Homebrew GLEW
    set(GLEW_INCLUDE_DIR "${BREW_PREFIX}/opt/glew/include")
    set(GLEW_LIB_DIR "${BREW_PREFIX}/opt/glew/lib")
    
    if(EXISTS "${GLEW_INCLUDE_DIR}/GL/glew.h")
        target_include_directories(Platform PUBLIC ${GLEW_INCLUDE_DIR})
        # Link to the dylib on macOS
        find_library(GLEW_LIBRARY GLEW PATHS "${GLEW_LIB_DIR}" NO_DEFAULT_PATH)
        if(GLEW_LIBRARY)
            target_link_libraries(Platform PUBLIC ${GLEW_LIBRARY})
            message(STATUS "Found GLEW (Homebrew): ${GLEW_LIBRARY}")
            set(GLEW_FOUND_LOCAL TRUE)
        endif()
    endif()
elseif(WIN32)
    # Windows: parent may set GLEW_ROOT (camera_system2/libs/glew-2.1.0). Otherwise GAME_LIBS_DIR.
    # The glew git submodule is source-only. Install the official win32 zip into that directory
    # so the root stays the chosen libs tree.
    if(NOT GLEW_ROOT)
        set(GLEW_ROOT "${GAME_LIBS_DIR}/glew-2.1.0")
    endif()
    set(_glew_marker "${GLEW_ROOT}/include/GL/glew.h")
    set(_glew_win_lib "${GLEW_ROOT}/lib/Release/x64/glew32.lib")
    if(NOT EXISTS "${_glew_marker}" OR NOT EXISTS "${_glew_win_lib}")
        set(_glew_xdir "${CMAKE_BINARY_DIR}/glew-2.1.0-win32-extract")
        set(_glew_packed "")
        if(EXISTS "${_glew_xdir}/glew-2.1.0/include/GL/glew.h" AND EXISTS "${_glew_xdir}/glew-2.1.0/lib/Release/x64/glew32.lib")
            set(_glew_packed "${_glew_xdir}/glew-2.1.0")
        elseif(EXISTS "${_glew_xdir}/include/GL/glew.h" AND EXISTS "${_glew_xdir}/lib/Release/x64/glew32.lib")
            set(_glew_packed "${_glew_xdir}")
        else()
            set(_glew_zip "${CMAKE_BINARY_DIR}/glew-2.1.0-win32.zip")
            set(_glew_url "https://github.com/nigels-com/glew/releases/download/glew-2.1.0/glew-2.1.0-win32.zip")
            if(NOT EXISTS "${_glew_zip}")
                message(STATUS "Downloading GLEW 2.1.0 Windows release (headers + libs)...")
                file(DOWNLOAD "${_glew_url}" "${_glew_zip}" TLS_VERIFY ON STATUS _glew_dlst)
                list(GET _glew_dlst 0 _glew_dlcode)
                if(NOT _glew_dlcode EQUAL 0)
                    list(GET _glew_dlst 1 _glew_dlmsg)
                    message(FATAL_ERROR "GLEW download failed (${_glew_dlmsg}). Get ${_glew_url} manually.")
                endif()
            endif()
            file(REMOVE_RECURSE "${_glew_xdir}")
            file(MAKE_DIRECTORY "${_glew_xdir}")
            file(ARCHIVE_EXTRACT INPUT "${_glew_zip}" DESTINATION "${_glew_xdir}")
            if(EXISTS "${_glew_xdir}/glew-2.1.0/include/GL/glew.h")
                set(_glew_packed "${_glew_xdir}/glew-2.1.0")
            elseif(EXISTS "${_glew_xdir}/include/GL/glew.h")
                set(_glew_packed "${_glew_xdir}")
            else()
                message(FATAL_ERROR "GLEW zip layout not recognized under ${_glew_xdir}")
            endif()
        endif()
        foreach(_glew_part IN ITEMS include lib bin)
            if(EXISTS "${_glew_packed}/${_glew_part}")
                file(COPY "${_glew_packed}/${_glew_part}" DESTINATION "${GLEW_ROOT}")
            endif()
        endforeach()
        if(NOT EXISTS "${_glew_marker}" OR NOT EXISTS "${_glew_win_lib}")
            message(FATAL_ERROR "GLEW win32 release did not install into ${GLEW_ROOT}")
        endif()
        message(STATUS "Installed GLEW win32 release into ${GLEW_ROOT}")
    endif()
    set(GLEW_INCLUDE_DIR "${GLEW_ROOT}/include")
    set(GLEW_LIB_DIR "${GLEW_ROOT}/lib/Release/x64")
    set(GLEW_DLL_DIR "${GLEW_ROOT}/bin/Release/x64")

    if(EXISTS "${GLEW_INCLUDE_DIR}/GL/glew.h" AND EXISTS "${GLEW_LIB_DIR}/glew32.lib")
        target_include_directories(Platform PUBLIC ${GLEW_INCLUDE_DIR})
        target_link_libraries(Platform PUBLIC "${GLEW_LIB_DIR}/glew32.lib")
        message(STATUS "Found GLEW: ${GLEW_ROOT}")
        set(GLEW_FOUND_LOCAL TRUE)

        if(EXISTS "${GLEW_DLL_DIR}/glew32.dll")
            add_custom_command(TARGET Platform POST_BUILD
                COMMAND ${CMAKE_COMMAND} -E copy_if_different
                "${GLEW_DLL_DIR}/glew32.dll"
                "$<TARGET_FILE_DIR:Platform>"
                COMMENT "Copying GLEW DLL to output directory"
            )
        endif()
    endif()
elseif(UNIX)
    find_package(GLEW REQUIRED)
    target_link_libraries(Platform PUBLIC GLEW::GLEW)
    message(STATUS "Found GLEW (system)")
    set(GLEW_FOUND_LOCAL TRUE)
endif()

if(NOT GLEW_FOUND_LOCAL)
    message(WARNING "GLEW not found")
endif()

# GLFW for windowing
set(GLFW_FOUND_LOCAL FALSE)

if(USE_HOMEBREW)
    # macOS: Use Homebrew GLFW
    set(GLFW_INCLUDE_DIR "${BREW_PREFIX}/opt/glfw/include")
    set(GLFW_LIB_DIR "${BREW_PREFIX}/opt/glfw/lib")
    
    if(EXISTS "${GLFW_INCLUDE_DIR}/GLFW/glfw3.h")
        target_include_directories(Platform PUBLIC ${GLFW_INCLUDE_DIR})
        find_library(GLFW_LIBRARY glfw PATHS "${GLFW_LIB_DIR}" NO_DEFAULT_PATH)
        if(GLFW_LIBRARY)
            target_link_libraries(Platform PUBLIC ${GLFW_LIBRARY})
            message(STATUS "Found GLFW (Homebrew): ${GLFW_LIBRARY}")
            set(GLFW_FOUND_LOCAL TRUE)
        endif()
    endif()
elseif(WIN32)
    # Windows: Build from source (parent may set GLFW_ROOT, e.g. camera_system2/libs/glfw-3.4)
    if(NOT GLFW_ROOT)
        set(GLFW_ROOT "${GAME_LIBS_DIR}/glfw-3.4")
    endif()
    set(GLFW_INCLUDE_DIR "${GLFW_ROOT}/include")

if(EXISTS "${GLFW_INCLUDE_DIR}/GLFW/glfw3.h")
    set(GLFW_BUILD_DOCS OFF CACHE BOOL "" FORCE)
    set(GLFW_BUILD_TESTS OFF CACHE BOOL "" FORCE)
    set(GLFW_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
    set(GLFW_INSTALL OFF CACHE BOOL "" FORCE)
    # Match AstralWorlds / stock GLFW: do not force STATIC here. Forcing STATIC while the root
    # CMake still copied vcpkg's glfw3.dll next to the exe led to loading the wrong DLL (mixed ABI).

    add_subdirectory("${GLFW_ROOT}" "${CMAKE_BINARY_DIR}/glfw" EXCLUDE_FROM_ALL)
    target_include_directories(glfw INTERFACE ${GLFW_INCLUDE_DIR})
    target_link_libraries(Platform PUBLIC glfw)
    get_target_property(_GLFW_TGT_TYPE glfw TYPE)
    message(STATUS "Found GLFW (building from source): ${GLFW_ROOT} (target type: ${_GLFW_TGT_TYPE})")
    message(STATUS "  If you previously forced STATIC and copied vcpkg glfw3.dll, delete ${CMAKE_BINARY_DIR}/glfw and reconfigure.")
        set(GLFW_FOUND_LOCAL TRUE)
    endif()
elseif(UNIX)
    find_package(glfw3 REQUIRED)
    target_link_libraries(Platform PUBLIC glfw)
    message(STATUS "Found GLFW (system)")
    set(GLFW_FOUND_LOCAL TRUE)
endif()

if(NOT GLFW_FOUND_LOCAL)
    message(WARNING "GLFW not found")
endif()

# GLM for math (header-only)
set(GLM_FOUND_LOCAL FALSE)

if(USE_HOMEBREW)
    # macOS: Use Homebrew GLM
    set(GLM_INCLUDE_DIR "${BREW_PREFIX}/opt/glm/include")
    
    if(EXISTS "${GLM_INCLUDE_DIR}/glm/glm.hpp")
        target_include_directories(Platform PUBLIC ${GLM_INCLUDE_DIR})
        message(STATUS "Found GLM (Homebrew): ${GLM_INCLUDE_DIR}")
        set(GLM_FOUND_LOCAL TRUE)
    endif()
elseif(WIN32)
    # Windows: game_libs (prefer glm-1.0.2 layout; also accept flat glm/)
    set(_GLM_CANDIDATES
        "${GAME_LIBS_DIR}/glm-1.0.2"
        "${GAME_LIBS_DIR}/glm"
    )
    foreach(_glm_root IN LISTS _GLM_CANDIDATES)
        if(EXISTS "${_glm_root}/glm/glm.hpp")
            set(GLM_ROOT "${_glm_root}")
            set(GLM_INCLUDE_DIR "${_glm_root}")
            target_include_directories(Platform PUBLIC ${GLM_INCLUDE_DIR})
            message(STATUS "Found GLM: ${GLM_ROOT}")
            set(GLM_FOUND_LOCAL TRUE)
            break()
        elseif(EXISTS "${_glm_root}/glm.hpp")
            # Headers live directly under glm/ — include parent so #include <glm/glm.hpp> works
            get_filename_component(GLM_INCLUDE_DIR "${_glm_root}" DIRECTORY)
            set(GLM_ROOT "${_glm_root}")
            target_include_directories(Platform PUBLIC ${GLM_INCLUDE_DIR})
            message(STATUS "Found GLM (flat): ${GLM_ROOT}")
            set(GLM_FOUND_LOCAL TRUE)
            break()
        endif()
    endforeach()
elseif(UNIX)
    find_package(glm CONFIG QUIET)
    if(glm_FOUND)
        target_link_libraries(Platform PUBLIC glm::glm)
        message(STATUS "Found GLM (system package)")
    else()
        find_path(GLM_INCLUDE_DIR glm/glm.hpp)
        if(GLM_INCLUDE_DIR)
            target_include_directories(Platform PUBLIC ${GLM_INCLUDE_DIR})
            message(STATUS "Found GLM headers: ${GLM_INCLUDE_DIR}")
        endif()
    endif()
    if(glm_FOUND OR GLM_INCLUDE_DIR)
        set(GLM_FOUND_LOCAL TRUE)
    endif()
endif()

if(NOT GLM_FOUND_LOCAL)
    message(FATAL_ERROR
        "GLM not found (expected ${GAME_LIBS_DIR}/glm-1.0.2/glm/glm.hpp).\n"
        "Init RenderingEngine libs submodules: git -C RenderingEngine submodule update --init --recursive")
endif()

# Assimp for model loading
set(ASSIMP_FOUND_LOCAL FALSE)

if(USE_HOMEBREW)
    # macOS: Use Homebrew Assimp
    set(ASSIMP_INCLUDE_DIR "${BREW_PREFIX}/opt/assimp/include")
    set(ASSIMP_LIB_DIR "${BREW_PREFIX}/opt/assimp/lib")
    
    if(EXISTS "${ASSIMP_INCLUDE_DIR}/assimp/Importer.hpp")
        target_include_directories(Platform PUBLIC ${ASSIMP_INCLUDE_DIR})
        find_library(ASSIMP_LIBRARY assimp PATHS "${ASSIMP_LIB_DIR}" NO_DEFAULT_PATH)
        if(ASSIMP_LIBRARY)
            target_link_libraries(Platform PUBLIC ${ASSIMP_LIBRARY})
            message(STATUS "Found Assimp (Homebrew): ${ASSIMP_LIBRARY}")
            set(ASSIMP_FOUND_LOCAL TRUE)
        endif()
    endif()
elseif(WIN32)
    # Windows: Try new 6.0.2 location first
set(ASSIMP_NEW_ROOT "${GAME_LIBS_DIR}/assimp-6.0.2")
set(ASSIMP_OLD_ROOT "${GAME_LIBS_DIR}/assimp")
    set(ASSIMP_LIB_DIR "${GAME_LIBS_DIR}/assimp_lib")
set(ASSIMP_INCLUDE_DIR "${ASSIMP_NEW_ROOT}/include")

set(ASSIMP_CMAKE_MODULES_DIR "${ASSIMP_NEW_ROOT}/cmake-modules")
set(ASSIMP_HAS_COMPLETE_SOURCE FALSE)

if(EXISTS "${ASSIMP_INCLUDE_DIR}/assimp/Importer.hpp" 
   AND EXISTS "${ASSIMP_NEW_ROOT}/CMakeLists.txt"
   AND EXISTS "${ASSIMP_NEW_ROOT}/contrib/zlib")
    if(EXISTS "${ASSIMP_CMAKE_MODULES_DIR}/assimp-plain-config.cmake.in")
        set(ASSIMP_HAS_COMPLETE_SOURCE TRUE)
    endif()
endif()

if(ASSIMP_HAS_COMPLETE_SOURCE)
    set(ASSIMP_BUILD_TESTS OFF CACHE BOOL "" FORCE)
    set(ASSIMP_BUILD_SAMPLES OFF CACHE BOOL "" FORCE)
    set(ASSIMP_INSTALL OFF CACHE BOOL "" FORCE)
    set(ASSIMP_BUILD_ASSIMP_TOOLS OFF CACHE BOOL "" FORCE)
    set(ASSIMP_BUILD_DOCS OFF CACHE BOOL "" FORCE)
        set(ASSIMP_BUILD_ZLIB ON CACHE BOOL "" FORCE)
    
    add_subdirectory("${ASSIMP_NEW_ROOT}" "${CMAKE_BINARY_DIR}/assimp" EXCLUDE_FROM_ALL)
    target_link_libraries(Platform PUBLIC assimp)
    target_include_directories(Platform PUBLIC ${ASSIMP_INCLUDE_DIR})
    
    message(STATUS "Found Assimp 6.0.2 source: ${ASSIMP_NEW_ROOT}")
        message(STATUS "  Building from source (may take a few minutes on first build)")
        set(ASSIMP_FOUND_LOCAL TRUE)
else()
        message(STATUS "Assimp source incomplete, trying pre-built libraries...")
    
    find_path(ASSIMP_INCLUDE_DIR_FOUND 
        NAMES assimp/Importer.hpp
        PATHS
            "${ASSIMP_NEW_ROOT}/include"
            "${ASSIMP_OLD_ROOT}/include"
            "${GAME_LIBS_DIR}/assimp/include"
        PATH_SUFFIXES include
        NO_DEFAULT_PATH
    )
    
    find_library(ASSIMP_LIBRARY
        NAMES assimp assimp-vc143-mt assimp-vc142-mt
        PATHS
            "${ASSIMP_LIB_DIR}"
            "${ASSIMP_NEW_ROOT}/lib"
            "${ASSIMP_OLD_ROOT}/lib"
            "${GAME_LIBS_DIR}/assimp/lib"
        PATH_SUFFIXES lib lib/Release lib/x64 Release/lib Debug/lib
        NO_DEFAULT_PATH
    )
    
    if(ASSIMP_INCLUDE_DIR_FOUND AND ASSIMP_LIBRARY)
        target_include_directories(Platform PUBLIC ${ASSIMP_INCLUDE_DIR_FOUND})
        target_link_libraries(Platform PUBLIC ${ASSIMP_LIBRARY})
        message(STATUS "Found Assimp (pre-built): ${ASSIMP_INCLUDE_DIR_FOUND}")
            set(ASSIMP_FOUND_LOCAL TRUE)
        
            # Copy DLL if it exists
            set(ASSIMP_DLL "${ASSIMP_LIB_DIR}/assimp-vc143-mt.dll")
            if(NOT EXISTS "${ASSIMP_DLL}")
                set(ASSIMP_DLL "${ASSIMP_OLD_ROOT}/assimp-vc143-mt.dll")
            endif()
        if(EXISTS "${ASSIMP_DLL}")
            add_custom_command(TARGET Platform POST_BUILD
                COMMAND ${CMAKE_COMMAND} -E copy_if_different
                "${ASSIMP_DLL}"
                "$<TARGET_FILE_DIR:Platform>"
            )
            endif()
        endif()
    endif()
elseif(UNIX)
    find_package(assimp CONFIG QUIET)
    if(assimp_FOUND)
        target_link_libraries(Platform PUBLIC assimp::assimp)
        message(STATUS "Found Assimp (system package)")
        set(ASSIMP_FOUND_LOCAL TRUE)
    else()
        find_package(PkgConfig QUIET)
        if(PkgConfig_FOUND)
            pkg_check_modules(ASSIMP_PC IMPORTED_TARGET assimp)
            if(ASSIMP_PC_FOUND)
                target_link_libraries(Platform PUBLIC PkgConfig::ASSIMP_PC)
                message(STATUS "Found Assimp (pkg-config)")
                set(ASSIMP_FOUND_LOCAL TRUE)
            endif()
        endif()
    endif()
endif()

if(NOT ASSIMP_FOUND_LOCAL)
    message(WARNING "Assimp not found - model loading will not be available")
endif()

# Expose GLEW runtime path for test executables (gtest discovery runs EngineTests.exe).
if(WIN32 AND DEFINED GLEW_DLL_DIR AND EXISTS "${GLEW_DLL_DIR}/glew32.dll")
    set(ENGINE_GLEW_RUNTIME_DLL "${GLEW_DLL_DIR}/glew32.dll" PARENT_SCOPE)
endif()

# Platform-specific libraries
if(WIN32)
    target_link_libraries(Platform PUBLIC winmm ws2_32)
    if(ENGINE_ENABLE_AUDIO)
        target_link_libraries(Platform PRIVATE ole32)
    endif()
elseif(UNIX AND NOT APPLE)
    target_link_libraries(Platform PUBLIC dl)
endif()

# macOS-specific frameworks
if(APPLE)
    find_library(COCOA_FRAMEWORK Cocoa)
    find_library(IOKIT_FRAMEWORK IOKit)
    find_library(COREVIDEO_FRAMEWORK CoreVideo)
    if(COCOA_FRAMEWORK AND IOKIT_FRAMEWORK AND COREVIDEO_FRAMEWORK)
        target_link_libraries(Platform PUBLIC ${COCOA_FRAMEWORK} ${IOKIT_FRAMEWORK} ${COREVIDEO_FRAMEWORK})
    endif()
endif()

message(STATUS "")
message(STATUS "Platform Library Configuration:")
message(STATUS "  Render sources: ${PLATFORM_SOURCES}")
if(USE_HOMEBREW)
    message(STATUS "  Using Homebrew dependencies from: ${BREW_PREFIX}")
    message(STATUS "  GLEW: ${GLEW_FOUND_LOCAL}")
    message(STATUS "  GLFW: ${GLFW_FOUND_LOCAL}")
    message(STATUS "  GLM: ${GLM_FOUND_LOCAL}")
    message(STATUS "  Assimp: ${ASSIMP_FOUND_LOCAL}")
else()
    message(STATUS "  GLEW: ${GLEW_ROOT}")
    message(STATUS "  GLFW: ${GLFW_ROOT}")
    message(STATUS "  GLM: ${GLM_ROOT}")
    message(STATUS "  Assimp: ${ASSIMP_NEW_ROOT}")
endif()
message(STATUS "")
