## Go, Rust, .NET
Go는 go.mod와 `go version`, `go env GOMOD`를 확인하고 모듈 안에서 go test ./...를 사용한다. Rust는 rust-toolchain.toml, `rustup show active-toolchain`, `cargo --version`, Cargo.lock을 확인한다. 잠금 유지가 필요하면 cargo check --locked를 쓴다. .NET은 global.json, `dotnet --list-sdks`, 솔루션 경로를 확인하고 복원과 빌드를 구분한다. 필요한 도구 체인만 검사한다.
